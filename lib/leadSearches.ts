import { query, queryOne } from '@/lib/db'
import { scbAttribution, sourcePolicy, type LeadSourceId } from '@/lib/leads/sources'
import type { LeadResult } from '@/lib/types'
import { parseSizeFilter, parseSizeSort, type SizeFilter, type SizeSort } from '@/lib/leads/scbSize'
import { maskLeadResults, maskStoredContacts, SuppressionUnavailableError } from '@/lib/leads/suppression'
import { maskScbSearch } from '@/lib/leads/scbChecks'

// Sökhistorik (tabellen lead_searches): genomförda leadsökningar och resultat, så att de kan öppnas igen
// utan krediter eller nya anrop. Sparas i 30 dagar, högst 20 per konto, och bara för källor vars policy
// tillåter lagring (lib/leads/sources.ts). Alla frågor är begränsade till den inloggade användaren.
//
// Skydd: en källa utan skriftligt bekräftad licens ('overifierad' eller 'muntligt_godkand') får INTE lagras i
// sökhistoriken enbart för att store är true. Det kräver ett uttryckligt driftbeslut: ZOLTRA_SEARCH_HISTORY_UNVERIFIED=1.
// Sparade leads (som användaren väljer själv) påverkas inte.
//
// Spärrade kontaktuppgifter (lib/leads/suppression.ts) filtreras när en sökning öppnas och exporteras, även i kopior
// som sparades innan spärren lades in. Kan spärrlistan inte kontrolleras visas sökningen utan kontaktuppgifter och
// contactsHidden blir true; exporten avbryts i stället.

// Högst 30 dagar enligt SCB:s villkor: gallras efter 28 dagar – samma gräns och motivering som
// SCB_RETENTION_DAYS i lib/leads/scbRetention.ts
export const SEARCH_RETENTION_DAYS = 28
const MAX_SEARCHES_PER_USER = 20
const RETAINED = `created_at >= NOW() - INTERVAL '${SEARCH_RETENTION_DAYS} days'`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface LeadSearchParams {
  leadIndustry: string
  searchCity: string
  searchRadiusKm: number | null
  branches: { kod: string; namn: string }[]
  /** Storleksfiltret i SCB-sökningen (saknas i äldre sökningar = alla storlekar) */
  sizeClass?: SizeFilter
  /** Sorteringsvalet i SCB-sökningen (saknas i äldre sökningar = standard) */
  sizeSort?: SizeSort
  /** SCB-listan lästes inte helt (rad- eller tidsgräns) */
  truncated?: boolean
}

export interface LeadSearchSummary { id: string; createdAt: string; params: LeadSearchParams; message: string; count: number }
export interface LeadSearch extends LeadSearchSummary {
  source: LeadSourceId
  results: LeadResult[]
  /** Hämtade kontaktuppgifter per lead-id, i samma form som kontaktuppslaget svarar */
  contacts: Record<string, unknown>
  /** Spärrlistan kunde inte kontrolleras: inga kontaktuppgifter i svaret */
  contactsHidden?: true
}

/** Resultat och kontaktuppgifter utan spärrade uppgifter. */
async function withoutSuppressed(source: LeadSourceId, results: LeadResult[], contacts: Record<string, unknown>) {
  const masked = await maskLeadResults(results)
  const stored = await maskStoredContacts(contacts)
  // Därefter SCB:s spärrstatus (lib/leads/scbChecks.ts) – båda måste tillåta uppgiften
  const scb = source === 'scb' ? await maskScbSearch(masked.leads, stored.contacts) : { results: masked.leads, contacts: stored.contacts }
  return { results: scb.results, contacts: scb.contacts, hidden: masked.hidden || stored.hidden }
}

interface Row { id: string; source: LeadSourceId; params: LeadSearchParams; message: string; results: LeadResult[]; contacts: Record<string, unknown>; count: number; created_at: Date }

/** Får källans resultat lagras i sökhistoriken? store krävs, och för ogranskad licens även ett uttryckligt beslut. */
export function searchHistoryAllowed(source: LeadSourceId): boolean {
  const policy = sourcePolicy(source)
  if (!policy.store) return false
  return policy.licenseStatus === 'bekräftad' || process.env.ZOLTRA_SEARCH_HISTORY_UNVERIFIED === '1'
}

const toSummary = (row: Row): LeadSearchSummary => ({
  id: row.id, createdAt: new Date(row.created_at).toISOString(), params: row.params, message: row.message, count: Number(row.count),
})

/** Tar bort sökningar äldre än 30 dagar (alla konton) och, med userId, allt utöver de 20 senaste för kontot. */
export async function pruneLeadSearches(userId?: string): Promise<void> {
  await query(`DELETE FROM lead_searches WHERE NOT (${RETAINED})`)
  if (userId) {
    await query(
      `DELETE FROM lead_searches WHERE user_id = $1 AND id NOT IN (
         SELECT id FROM lead_searches WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${MAX_SEARCHES_PER_USER})`,
      [userId]
    )
  }
}

/** Sparar en genomförd sökning. Returnerar id, eller null om källan inte får lagras eller sparandet misslyckades (sökningen gäller ändå). */
export async function saveLeadSearch(userId: string, source: LeadSourceId, params: LeadSearchParams, message: string, results: LeadResult[]): Promise<string | null> {
  if (!searchHistoryAllowed(source)) return null
  try {
    const row = await queryOne<{ id: string }>(
      'INSERT INTO lead_searches (user_id, source, params, message, results) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [userId, source, JSON.stringify({
        leadIndustry: params.leadIndustry.slice(0, 300), searchCity: params.searchCity.slice(0, 100),
        searchRadiusKm: params.searchRadiusKm, branches: params.branches.slice(0, 5),
        ...(params.sizeClass ? { sizeClass: parseSizeFilter(params.sizeClass) } : {}),
        ...(params.sizeSort && params.sizeSort !== 'standard' ? { sizeSort: parseSizeSort(params.sizeSort) } : {}),
        ...(params.truncated ? { truncated: true } : {}),
      }), message.slice(0, 500), JSON.stringify(results)]
    )
    await pruneLeadSearches(userId)
    return row?.id ?? null
  } catch (err) {
    console.error('[zoltra] Kunde inte spara sökhistorik:', (err as Error)?.message)
    return null
  }
}

export async function listLeadSearches(userId: string): Promise<LeadSearchSummary[]> {
  const rows = await query<Row>(
    `SELECT id, source, params, message, jsonb_array_length(results) AS count, created_at FROM lead_searches
     WHERE user_id = $1 AND ${RETAINED} ORDER BY created_at DESC LIMIT ${MAX_SEARCHES_PER_USER}`,
    [userId]
  )
  return rows.filter(row => searchHistoryAllowed(row.source)).map(toSummary)
}

/** En egen sökning med resultat. Null om den inte finns, tillhör någon annan, är för gammal eller källan inte får lagras. */
export async function getLeadSearch(userId: string, id: string): Promise<LeadSearch | null> {
  if (!UUID.test(id)) return null
  const row = await queryOne<Row>(
    `SELECT id, source, params, message, results, contacts, jsonb_array_length(results) AS count, created_at FROM lead_searches
     WHERE id = $1 AND user_id = $2 AND ${RETAINED}`,
    [id, userId]
  )
  if (!row || !searchHistoryAllowed(row.source)) return null
  const { results, contacts, hidden } = await withoutSuppressed(row.source, row.results, row.contacts)
  return { ...toSummary(row), source: row.source, results, contacts, ...(hidden ? { contactsHidden: true as const } : {}) }
}

export async function deleteLeadSearch(userId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false
  return Boolean(await queryOne('DELETE FROM lead_searches WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]))
}

/** Finns leadet i en egen, sparad sökning som fortfarande gäller? Behörighet för kontaktuppslag från sökhistoriken. */
export async function searchContainsLead(userId: string, searchId: unknown, source: LeadSourceId, leadId: string): Promise<boolean> {
  if (typeof searchId !== 'string' || !UUID.test(searchId) || !searchHistoryAllowed(source)) return false
  const row = await queryOne(
    `SELECT 1 AS ok FROM lead_searches
     WHERE id = $1 AND user_id = $2 AND source = $4 AND ${RETAINED} AND results @> jsonb_build_array(jsonb_build_object('id', $3::text))`,
    [searchId, userId, leadId, source]
  )
  return Boolean(row)
}

/**
 * Sparar hämtade kontaktuppgifter för ett lead i en egen sökning. Uppdateras bara om sökningen tillhör användaren,
 * finns kvar och innehåller leadet. Fel påverkar aldrig kontaktuppslaget.
 */
export async function saveSearchContact(userId: string, searchId: unknown, source: LeadSourceId, leadId: string, contact: unknown): Promise<void> {
  if (typeof searchId !== 'string' || !UUID.test(searchId) || !searchHistoryAllowed(source)) return
  try {
    await query(
      `UPDATE lead_searches SET contacts = contacts || jsonb_build_object($3::text, $4::jsonb)
       WHERE id = $1 AND user_id = $2 AND source = $5 AND ${RETAINED} AND results @> jsonb_build_array(jsonb_build_object('id', $3::text))`,
      [searchId, userId, leadId, JSON.stringify(contact), source]
    )
  } catch (err) {
    console.error('[zoltra] Kunde inte spara kontaktuppgifter i sökhistoriken:', (err as Error)?.message)
  }
}

/** Sökhistorik i dataexporten, bara för källor vars policy tillåter export. Spärrade uppgifter ingår inte. */
export async function exportLeadSearches(userId: string) {
  const rows = await query<Row>(
    `SELECT id, source, params, message, results, contacts, created_at FROM lead_searches WHERE user_id = $1 ORDER BY created_at DESC`,
    [userId]
  )
  return Promise.all(rows.filter(row => sourcePolicy(row.source).export).map(async row => {
    const { results, contacts, hidden } = await withoutSuppressed(row.source, row.results, row.contacts)
    // Exporten ska vara fullständig: hellre inget svar än en export där uppgifter tyst saknas
    if (hidden) throw new SuppressionUnavailableError('Spärrlistan kunde inte kontrolleras')
    const attribution = scbAttribution(row.source)
    return { id: row.id, source: row.source, ...(attribution ? { source_attribution: attribution } : {}), params: row.params, message: row.message, results, contacts, created_at: row.created_at }
  }))
}
