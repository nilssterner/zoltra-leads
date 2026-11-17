import type { PoolClient } from 'pg'
import { normalizeSuppressionEmail, normalizeSuppressionPhone, suppressionHash, type SuppressionKind } from '@/lib/leads/suppression'

// Administrativ registrering av en spärr efter en verifierad invändning mot direktmarknadsföring
// (rutinen: docs/gdpr-invandningar.md). Körs bara via skriptet tests/suppression.run.ts – det finns ingen endpoint.
//
// - Spärren sparas som HMAC-hash med ärendereferens och verifieringssätt. Värdet sparas, loggas och returneras aldrig.
// - Zoltras egna kopior (sökhistoriken, lead_searches) rensas: uppgiften ersätts med status 'suppressed'.
// - Kundernas egna uppgifter (sparade leads, mejlhistorik, utkorg, uppföljningar) ändras INTE – de döljs vid läsning.
//   De räknas bara, som underlag för underrättelse till kunderna (GDPR artikel 19).

export const VERIFICATION_METHODS = ['email_reply', 'sms_code', 'phone_callback', 'company_representative'] as const
export type VerificationMethod = typeof VERIFICATION_METHODS[number]
export const REQUEST_REF = /^INV-\d{4}-\d{3,6}$/

export interface SuppressionRequest {
  kind: SuppressionKind
  value: string
  requestRef: string
  verifiedBy: VerificationMethod
}

export interface SuppressionReport {
  /** false om värdet redan var spärrat (då ändras inget i spärrlistan) */
  added: boolean
  /** Sökningar i sökhistoriken där uppgiften rensades (vid torrkörning: skulle rensas) */
  searchHistoryRows: number
  /** Kundernas egna kopior: antal rader och antal berörda konton (underlag för underrättelse) */
  customerCopies: { savedLeads: number; emailHistory: number; outbox: number; followUps: number; accounts: number }
}

/** Kontrollerar begäran och returnerar det normaliserade värdet. Kastar ett fel utan att visa värdet. */
function validate(req: SuppressionRequest): string {
  if (req.kind !== 'email' && req.kind !== 'phone') throw new Error('Typen måste vara email eller phone')
  if (!REQUEST_REF.test(req.requestRef)) throw new Error('Ärendereferensen måste ha formen INV-ÅÅÅÅ-NNN')
  if (!VERIFICATION_METHODS.includes(req.verifiedBy)) throw new Error(`Verifieringssättet måste vara ett av: ${VERIFICATION_METHODS.join(', ')}`)
  const normalized = req.kind === 'email' ? normalizeSuppressionEmail(req.value) : normalizeSuppressionPhone(req.value)
  if (!normalized) throw new Error(req.kind === 'email' ? 'E-postadressen kunde inte tolkas' : 'Telefonnumret kunde inte tolkas')
  return normalized
}

const SUPPRESSED = { value: null, status: 'suppressed' }

/** Sökhistorikens kontaktuppgifter och resultat utan den spärrade uppgiften. Null om inget behövde ändras. */
function cleanSearch(row: { contacts: Record<string, unknown>; results: unknown[] }, matches: (value: unknown) => boolean, kind: SuppressionKind) {
  let changed = false
  const contacts = Object.fromEntries(Object.entries(row.contacts ?? {}).map(([id, entry]) => {
    if (!entry || typeof entry !== 'object') return [id, entry]
    const copy = { ...(entry as Record<string, unknown>) }
    const field = copy[kind] as Record<string, unknown> | undefined
    if (field && matches(field.value)) { copy[kind] = SUPPRESSED; changed = true }
    else if (field && kind === 'email' && matches(field.registeredValue)) {
      const { registeredValue: _removed, ...rest } = field
      copy[kind] = rest
      changed = true
    }
    return [id, copy]
  }))
  const results = (row.results ?? []).map(item => {
    const lead = item as Record<string, unknown>
    if (!lead || !matches(lead[kind])) return item
    changed = true
    return { ...lead, [kind]: kind === 'email' ? null : '', [`${kind}Status`]: 'suppressed' }
  })
  return changed ? { contacts, results } : null
}

/**
 * Registrerar spärren och rensar sökhistoriken i en transaktion (execute), eller räknar bara (torrkörning).
 * Kräver ZOLTRA_SUPPRESSION_KEY – samma nyckel som i den driftsättning som läser databasen.
 */
export async function addSuppression(client: PoolClient, req: SuppressionRequest, { execute }: { execute: boolean }): Promise<SuppressionReport> {
  const normalized = validate(req)
  const hash = suppressionHash(req.kind, normalized)!
  const normalize = req.kind === 'email' ? normalizeSuppressionEmail : normalizeSuppressionPhone
  const matches = (value: unknown) => normalize(value) === normalized
  // Förfiltrering i databasen: e-post exakt (gemener), telefon på de sista sju siffrorna; exakt jämförelse görs här
  const tail = normalized.replace(/\D/g, '').slice(-7)
  const like = req.kind === 'email' ? `%${normalized.replace(/[\\%_]/g, '\\$&')}%` : null
  const digits = (column: string) => `regexp_replace(${column}, '\\D', '', 'g') LIKE '%' || $1 || '%'`
  const textFilter = (column: string) => req.kind === 'email' ? `lower(${column}) LIKE $1` : digits(column)
  const param = req.kind === 'email' ? like : tail

  await client.query('BEGIN')
  try {
    const { rowCount: inserted } = execute
      ? await client.query(
        `INSERT INTO contact_suppressions (value_hash, kind, request_ref, verified_by) VALUES ($1, $2, $3, $4) ON CONFLICT (value_hash) DO NOTHING`,
        [hash, req.kind, req.requestRef, req.verifiedBy])
      : await client.query('SELECT 1 FROM contact_suppressions WHERE value_hash = $1 HAVING COUNT(*) = 0', [hash])

    // Zoltras sökhistorik: rensas
    const { rows: searches } = await client.query<{ id: string; contacts: Record<string, unknown>; results: unknown[] }>(
      `SELECT id, contacts, results FROM lead_searches WHERE ${textFilter('contacts::text')} OR ${textFilter('results::text')}`, [param])
    let searchHistoryRows = 0
    for (const row of searches) {
      const cleaned = cleanSearch(row, matches, req.kind)
      if (!cleaned) continue
      searchHistoryRows++
      if (execute) await client.query('UPDATE lead_searches SET contacts = $2, results = $3 WHERE id = $1', [row.id, JSON.stringify(cleaned.contacts), JSON.stringify(cleaned.results)])
    }

    // Kundernas egna kopior: räknas, ändras inte
    const users = new Set<string>()
    const count = async (sql: string, pick: (row: Record<string, unknown>) => unknown) => {
      const { rows } = await client.query<Record<string, unknown>>(sql, [param])
      const hits = rows.filter(row => matches(pick(row)))
      hits.forEach(row => users.add(String(row.user_id)))
      return hits.length
    }
    const savedLeads = await count(
      `SELECT user_id, ${req.kind} AS value FROM lead_contacts WHERE ${textFilter(req.kind)}`, row => row.value)
    const emailHistory = req.kind === 'email'
      ? await count(`SELECT user_id, form_data->>'prospectEmail' AS value FROM email_generations WHERE ${textFilter(`(form_data->>'prospectEmail')`)}`, row => row.value)
      : 0
    const outbox = req.kind === 'email' ? await count(`SELECT user_id, lead_email AS value FROM outbox WHERE ${textFilter('lead_email')}`, row => row.value) : 0
    const followUps = req.kind === 'email'
      ? await count(`SELECT user_id, lead_email AS value FROM sequence_enrollments WHERE ${textFilter('lead_email')}`, row => row.value)
      : 0

    await client.query(execute ? 'COMMIT' : 'ROLLBACK')
    return { added: (inserted ?? 0) > 0, searchHistoryRows, customerCopies: { savedLeads, emailHistory, outbox, followUps, accounts: users.size } }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null)
    throw err
  }
}
