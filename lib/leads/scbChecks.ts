import { pool, query } from '@/lib/db'
import { isBlocked } from '@/lib/leads/scbCodes'

// SCB:s reklamspärrar för sparade SCB-uppgifter (docs/scb-integration.md). Spärrstatusen sparas per arbetsställe
// (cfarNr) i scb_workplace_checks, bara från SCB:s eget svar i kontaktuppslaget (getWorkplaceContact) – aldrig från
// klienten. Kontaktuppgifter i sparade leads och sökhistoriken visas bara med verifierad status som är högst
// SCB_CHECK_MAX_AGE_MS gammal och där koden är 1 (lib/leads/scbCodes.ts). Allt annat döljer uppgiften (fail closed):
// saknad rad, för gammal kontroll, null eller okänd kod, ogiltigt cfarNr eller att tabellen inte kan läsas.
// Reklamspärr döljer telefon och e-post; telefon- och e-postspärr döljer respektive kanal.
// Inget i databasen ändras av maskningen. Ingen omkontroll eller återaktivering görs här.

export const SCB_CHECK_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000

export type ScbCheckReason = 'unverified' | 'advertising' | 'channel'
export type ScbKind = 'phone' | 'email'
/** I API-svar när kontaktuppgifter döljts på grund av SCB:s spärrstatus */
export interface ScbCheckResult { reason: ScbCheckReason; hidden: ScbKind[] }

interface CheckRow { cfar_nr: string | number; reklam_code: number | null; telefon_code: number | null; epost_code: number | null; status: string; checked_at: Date | string }

/** Kodvärde som ryms i SMALLINT, annars null (räknas som spärrat) */
const code = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= 32767 ? value : null)

/** Sparar SCB:s spärrkoder för ett arbetsställe. Fel loggas utan uppgifter; då visas inget senare (fail closed). */
export async function recordWorkplaceCheck(cfarNr: number, result: { reklam: unknown; telefon: unknown; epost: unknown } | 'not_found'): Promise<void> {
  if (!pool || !Number.isSafeInteger(cfarNr) || cfarNr <= 0) return
  const codes = result === 'not_found' ? [null, null, null] : [code(result.reklam), code(result.telefon), code(result.epost)]
  await query(
    `INSERT INTO scb_workplace_checks (cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at)
     VALUES ($1, $2, $3, $4, $5, now())
     ON CONFLICT (cfar_nr) DO UPDATE SET reklam_code = EXCLUDED.reklam_code, telefon_code = EXCLUDED.telefon_code,
       epost_code = EXCLUDED.epost_code, status = EXCLUDED.status, checked_at = EXCLUDED.checked_at`,
    [cfarNr, ...codes, result === 'not_found' ? 'not_found' : 'verified'],
  ).catch(err => console.error(`[zoltra] SCB-spärrstatus kunde inte sparas: ${(err as Error)?.constructor?.name ?? 'Error'}`))
}

/** cfarNr ur ett SCB-lead-id ("scb:<cfarNr>"), annars null */
export function cfarNrOf(id: unknown): number | null {
  const m = typeof id === 'string' ? /^scb:([1-9]\d{0,14})$/.exec(id) : null
  const n = m ? Number(m[1]) : NaN
  return Number.isSafeInteger(n) ? n : null
}

/** Uppgifter från SCB: källan scb eller ett SCB-id (klientens källa godtas inte ensam) */
const isScb = (source: unknown, id: unknown) => source === 'scb' || (typeof id === 'string' && id.startsWith('scb:'))

/** Vilka kanaler som får visas för ett arbetsställe enligt den sparade kontrollen */
export function contactAccess(check: CheckRow | undefined, now = Date.now()): { phone: boolean; email: boolean; reason?: ScbCheckReason } {
  const checkedAt = check ? new Date(check.checked_at).getTime() : NaN
  const fresh = check?.status === 'verified' && checkedAt <= now + 60_000 && now - checkedAt <= SCB_CHECK_MAX_AGE_MS
  if (!fresh) return { phone: false, email: false, reason: 'unverified' }
  if (isBlocked(check!.reklam_code)) return { phone: false, email: false, reason: 'advertising' }
  const phone = !isBlocked(check!.telefon_code)
  const email = !isBlocked(check!.epost_code)
  return phone && email ? { phone, email } : { phone, email, reason: 'channel' }
}

/** Kontrollerna för arbetsställena, eller null om tabellen inte kan läsas (alla räknas då som ej verifierade) */
async function loadChecks(cfarNrs: number[]): Promise<Map<number, CheckRow> | null> {
  if (!cfarNrs.length) return new Map()
  try {
    const rows = await query<CheckRow>(
      'SELECT cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at FROM scb_workplace_checks WHERE cfar_nr = ANY($1::bigint[])',
      [Array.from(new Set(cfarNrs))],
    )
    return new Map(rows.map(r => [Number(r.cfar_nr), r]))
  } catch (err) {
    console.error(`[zoltra] SCB-spärrstatus kunde inte läsas – SCB-kontaktuppgifter döljs: ${(err as Error)?.constructor?.name ?? 'Error'}`)
    return null
  }
}

/** Tomt värde av samma slag som originalet (null förblir null, annars tom sträng) */
const emptied = (value: unknown) => (value == null ? value : '')

/**
 * Sparade leads (lead_contacts, även kontoexporten): telefon och e-post för SCB-leads döljs utan verifierad,
 * aktuell spärrstatus. Körs efter GDPR-maskningen. Andra källor lämnas orörda.
 */
export async function maskScbSavedLeads<T extends object>(rows: T[]): Promise<(T & { scb_check?: ScbCheckResult })[]> {
  type Fields = { place_id?: unknown; source?: unknown; phone?: unknown; email?: unknown }
  const scbRows = rows.filter(r => isScb((r as Fields).source, (r as Fields).place_id))
  if (!scbRows.length) return rows
  const checks = await loadChecks(scbRows.map(r => cfarNrOf((r as Fields).place_id)).filter((n): n is number => n !== null))
  const now = Date.now()
  return rows.map(original => {
    const row = original as T & Fields
    if (!isScb(row.source, row.place_id)) return original
    const cfarNr = cfarNrOf(row.place_id)
    const access = checks && cfarNr !== null ? contactAccess(checks.get(cfarNr), now) : { phone: false, email: false, reason: 'unverified' as const }
    const hidden: ScbKind[] = []
    const copy = { ...row } as T & { scb_check?: ScbCheckResult }
    if (!access.phone && row.phone) { (copy as Record<string, unknown>).phone = emptied(row.phone); hidden.push('phone') }
    if (!access.email && row.email) { (copy as Record<string, unknown>).email = emptied(row.email); hidden.push('email') }
    if (hidden.length && access.reason) copy.scb_check = { reason: access.reason, hidden }
    return copy
  })
}

type StoredField = { value?: unknown; status?: unknown; registeredValue?: unknown; [key: string]: unknown }
const hiddenField = (reason: ScbCheckReason) => ({ value: null, status: reason === 'unverified' ? 'unverified' : 'blocked' })

/**
 * Sökhistoriken från SCB (lead_searches): kontaktuppgifterna (nycklade per lead-id "scb:<cfarNr>") och eventuella
 * kontaktfält i resultaten döljs utan verifierad, aktuell spärrstatus. Körs efter GDPR-maskningen.
 */
export async function maskScbSearch<R extends { id?: unknown; phone?: unknown; email?: unknown; phoneStatus?: unknown; emailStatus?: unknown }>(
  results: R[], contacts: Record<string, unknown>,
): Promise<{ results: R[]; contacts: Record<string, unknown> }> {
  const ids = [...results.map(r => r.id), ...Object.keys(contacts ?? {})]
  const checks = await loadChecks(ids.map(cfarNrOf).filter((n): n is number => n !== null))
  const now = Date.now()
  const accessFor = (id: unknown) => {
    const cfarNr = cfarNrOf(id)
    return checks && cfarNr !== null ? contactAccess(checks.get(cfarNr), now) : { phone: false, email: false, reason: 'unverified' as const }
  }
  const maskedResults = results.map(result => {
    const access = accessFor(result.id)
    const copy = { ...result } as Record<string, unknown>
    const reason = access.reason ?? 'channel'
    if (!access.phone && result.phone) { copy.phone = emptied(result.phone); copy.phoneStatus = hiddenField(reason).status }
    if (!access.email && result.email) { copy.email = emptied(result.email); copy.emailStatus = hiddenField(reason).status }
    return copy as R
  })
  const maskedContacts = Object.fromEntries(Object.entries(contacts ?? {}).map(([id, entry]) => {
    if (!entry || typeof entry !== 'object') return [id, entry]
    const access = accessFor(id)
    const reason = access.reason ?? 'channel'
    const copy = { ...(entry as Record<string, unknown>) }
    const phone = copy.phone as StoredField | undefined
    const email = copy.email as StoredField | undefined
    if (!access.phone && phone && (phone.value != null || phone.status === 'verified' || phone.status === 'unconfirmed')) copy.phone = hiddenField(reason)
    if (!access.email && email && (email.value != null || email.registeredValue != null || email.status === 'verified' || email.status === 'unconfirmed')) copy.email = hiddenField(reason)
    return [id, copy]
  }))
  return { results: maskedResults, contacts: maskedContacts }
}
