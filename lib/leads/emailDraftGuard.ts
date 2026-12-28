import { query, queryOne } from '@/lib/db'
import { cfarNrOf, contactAccess } from '@/lib/leads/scbChecks'
import { contactGrantAllows } from '@/lib/leads/contactGrant'
import { SEARCH_RETENTION_DAYS } from '@/lib/leadSearches'

// Serverns kontroll av SCB:s e-postspärr innan ett AI-mejlförslag skapas (app/api/generate-email/route.ts).
// Gränssnittet döljer knappen (lib/leads/emailBlock.ts), men det räcker inte: ett direkt API-anrop ska inte kunna
// kringgå spärren. Spärrstatusen läses bara från scb_workplace_checks, som fylls från SCB:s eget svar – aldrig från
// klientens uppgifter (emailStatus, contactStatus, källa). Samma regler som för sparade leads (contactAccess):
// kontroll högst 14 dagar gammal och kod 1 för både reklam och e-post. Allt annat spärrar (fail closed).
//
// Vilka SCB-arbetsställen kontrolleras:
//  1. Det lead klienten anger (leadId "scb:<cfarNr>"). Det måste höra till kontot: en giltig behörighet från en egen
//     sökning, en egen sökning i sökhistoriken eller ett eget sparat lead. Annars räknas statusen som okänd.
//  2. Alltid också kontots egna SCB-leads med samma företagsnamn (sparade leads och sökningar inom lagringstiden).
//     Det stoppar att klienten utelämnar eller byter leadId. Ett helt manuellt mejl till ett företag som inte finns
//     bland kontots SCB-uppgifter påverkas inte.

export type DraftDenial = 'blocked' | 'unknown'

export const SCB_DRAFT_BLOCKED_ERROR = 'Företaget har spärrat e-post för marknadsföring hos SCB. Mejlförslag kan därför inte skapas för det här företaget.'
export const SCB_DRAFT_UNKNOWN_ERROR = 'Mejlförslag kan skapas när SCB:s spärrstatus för e-post är kontrollerad. Hämta kontaktuppgifterna för företaget först.'

interface CheckRow { cfar_nr: string | number; reklam_code: number | null; telefon_code: number | null; epost_code: number | null; status: string; checked_at: Date | string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RETAINED = `created_at >= NOW() - INTERVAL '${SEARCH_RETENTION_DAYS} days'`

/** Namn för jämförelse: gemener, samlade blanksteg (samma företag med annan skiftläge eller blanksteg matchar) */
export const normalizedName = (name: unknown) => (typeof name === 'string' ? name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('sv-SE') : '')

/** Hör SCB-arbetsstället till kontot (egen behörighet, sökning eller sparat lead)? Fel räknas som nej. */
async function ownsScbLead(userId: string, leadId: string, cfarNr: number, searchId: unknown, grant: unknown): Promise<boolean> {
  if (contactGrantAllows(grant, userId, cfarNr)) return true
  if (typeof searchId === 'string' && UUID.test(searchId)) {
    const row = await queryOne(
      `SELECT 1 AS ok FROM lead_searches WHERE id = $1 AND user_id = $2 AND source = 'scb' AND ${RETAINED}
       AND results @> jsonb_build_array(jsonb_build_object('id', $3::text))`, [searchId, userId, leadId])
    if (row) return true
  }
  return Boolean(await queryOne(`SELECT 1 AS ok FROM lead_contacts WHERE user_id = $1 AND place_id = $2`, [userId, leadId]))
}

/** Kontots egna SCB-arbetsställen med samma namn (sparade leads och sökningar inom lagringstiden) */
async function scbLeadsNamed(userId: string, name: string): Promise<number[]> {
  const rows = await query<{ id: string | null }>(
    `SELECT place_id AS id FROM lead_contacts
       WHERE user_id = $1 AND (source = 'scb' OR place_id LIKE 'scb:%') AND lower(regexp_replace(btrim(name), '\\s+', ' ', 'g')) = $2
     UNION
     SELECT r.elem->>'id' AS id FROM lead_searches s, jsonb_array_elements(s.results) AS r(elem)
       WHERE s.user_id = $1 AND s.source = 'scb' AND s.${RETAINED} AND lower(regexp_replace(btrim(r.elem->>'name'), '\\s+', ' ', 'g')) = $2`,
    [userId, name],
  )
  // Ett sparat SCB-lead utan giltigt id (t.ex. efter rensning) går inte att kontrollera: räknas som okänt (-1)
  return rows.map(r => cfarNrOf(r.id) ?? -1)
}

/**
 * Null om mejlförslaget får skapas, annars 'blocked' (spärr enligt SCB) eller 'unknown' (status saknas, är för
 * gammal, leadet hör inte till kontot eller databasen kunde inte läsas). Påverkar inte leads från andra källor.
 */
export async function scbDraftDenial(userId: string, input: { leadId?: unknown; searchId?: unknown; contactGrant?: unknown; prospectName?: unknown }): Promise<DraftDenial | null> {
  try {
    const cfarNrs: number[] = []
    let denial: DraftDenial | null = null
    if (input.leadId !== undefined && input.leadId !== null && input.leadId !== '') {
      const leadId = typeof input.leadId === 'string' ? input.leadId : ''
      // Bara SCB-id kontrolleras här; andra källors id (t.ex. Google Places) påverkas inte
      if (leadId.startsWith('scb:')) {
        const cfarNr = cfarNrOf(leadId)
        if (cfarNr === null || !await ownsScbLead(userId, leadId, cfarNr, input.searchId, input.contactGrant)) denial = 'unknown'
        else cfarNrs.push(cfarNr)
      } else if (typeof input.leadId !== 'string') denial = 'unknown'
    }
    const name = normalizedName(input.prospectName)
    if (name) {
      for (const n of await scbLeadsNamed(userId, name)) {
        if (n === -1) denial ??= 'unknown'
        else cfarNrs.push(n)
      }
    }
    const unique = Array.from(new Set(cfarNrs))
    if (unique.length) {
      const rows = await query<CheckRow>(
        'SELECT cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at FROM scb_workplace_checks WHERE cfar_nr = ANY($1::bigint[])',
        [unique],
      )
      const checks = new Map(rows.map(r => [Number(r.cfar_nr), r]))
      const now = Date.now()
      for (const cfarNr of unique) {
        const access = contactAccess(checks.get(cfarNr), now)
        if (access.email) continue
        // Spärr går före okänt: användaren får det mest träffande beskedet
        if (access.reason === 'advertising' || access.reason === 'channel') return 'blocked'
        denial ??= 'unknown'
      }
    }
    return denial
  } catch (err) {
    console.error(`[zoltra] SCB-spärr för mejlförslag kunde inte kontrolleras – inget förslag skapas: ${(err as Error)?.constructor?.name ?? 'Error'}`)
    return 'unknown'
  }
}
