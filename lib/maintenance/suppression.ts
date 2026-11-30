import { randomUUID } from 'crypto'
import type { PoolClient } from 'pg'
import {
  databaseIdentity, IDENTITY_SQL, type IdentityRow, normalizeSuppressionEmail, normalizeSuppressionPhone, suppressionHash, suppressionKeyId, type SuppressionKind,
} from '@/lib/leads/suppression'
import { activeEntries, anchorStore, parseAnchor, suppressionDigest, type AnchorEntry, type AnchorStore, type SuppressionAnchor } from '@/lib/leads/suppressionAnchor'

// Administrativ hantering av spärrlistan efter verifierade invändningar mot direktmarknadsföring
// (rutinen: docs/gdpr-invandningar.md). Körs bara via skriptet tests/suppression.run.ts – det finns ingen endpoint.
//
// - Spärren sparas som HMAC-hash med ärendereferens och verifieringssätt. Värdet sparas, loggas och returneras aldrig.
// - Zoltras egna kopior (sökhistoriken, lead_searches) rensas: uppgiften ersätts med status 'suppressed'.
// - Kundernas egna uppgifter (sparade leads, mejlhistorik, utkorg, uppföljningar) ändras INTE – de döljs vid läsning.
//   De räknas bara, som underlag för underrättelse till kunderna (GDPR artikel 19).
// - Etapp 2: varje ändring görs i en transaktion med ett lås (bara en administratör åt gången). Ankaret skrivs med
//   ifMatch före COMMIT: misslyckas skrivningen ändras ingenting, och misslyckas COMMIT efter skrivningen skiljer sig
//   ankaret och databasen – då lämnas inga kontaktuppgifter ut förrän reconcile har körts. Inget raderas automatiskt.

export const VERIFICATION_METHODS = ['email_reply', 'sms_code', 'phone_callback', 'company_representative'] as const
export type VerificationMethod = typeof VERIFICATION_METHODS[number]
export const REQUEST_REF = /^INV-\d{4}-\d{3,6}$/
/**
 * Övningsspärr (GDPR etapp 2): registreras uttryckligen som test, aldrig som verifierad begäran. Bara i Vercel Preview
 * av stripe-preview, bara fiktiva adresser under TEST_DRILL_DOMAIN och ärendereferenser i den reserverade serien
 * INV-ÅÅÅÅ-9xxxxx (som verkliga ärenden aldrig får använda).
 */
export const TEST_DRILL = 'test_drill'
export const TEST_DRILL_REF = /^INV-\d{4}-9\d{5}$/
export const TEST_DRILL_DOMAIN = 'exempel.example'

export const testDrillEnvironment = (env: Record<string, string | undefined> = process.env) =>
  env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === 'stripe-preview'

/** Orsaken till att begäran inte godtas med hänsyn till övningsspärrar, eller null */
export function testDrillProblem(req: { kind: unknown; value: unknown; requestRef: string; verifiedBy: unknown }): string | null {
  if (req.verifiedBy !== TEST_DRILL) {
    return TEST_DRILL_REF.test(req.requestRef) ? 'Serien INV-ÅÅÅÅ-9xxxxx är reserverad för övningsspärrar (test_drill)' : null
  }
  if (!testDrillEnvironment()) return 'test_drill tillåts bara i Preview av stripe-preview'
  if (!TEST_DRILL_REF.test(req.requestRef)) return 'test_drill kräver en ärendereferens i serien INV-ÅÅÅÅ-9xxxxx'
  const email = req.kind === 'email' ? normalizeSuppressionEmail(req.value) : null
  if (!email || email.split('@')[1] !== TEST_DRILL_DOMAIN) return `test_drill kräver en fiktiv e-postadress under ${TEST_DRILL_DOMAIN}`
  return null
}

/** Lås för alla ändringar av spärrlistan (pg_advisory_xact_lock, släpps vid COMMIT/ROLLBACK). */
const ADMIN_LOCK = 72184400210

export interface SuppressionRequest {
  kind: SuppressionKind
  value: string
  requestRef: string
  verifiedBy: VerificationMethod | typeof TEST_DRILL
}

export interface SuppressionReport {
  /** false om värdet redan var spärrat (då ändras inget i spärrlistan) */
  added: boolean
  /** Sökningar i sökhistoriken där uppgiften rensades (vid torrkörning: skulle rensas) */
  searchHistoryRows: number
  /** Kundernas egna kopior: antal rader och antal berörda konton (underlag för underrättelse) */
  customerCopies: { savedLeads: number; emailHistory: number; outbox: number; followUps: number; accounts: number }
}

/** Ankarlager och databasadress (bara för identiteten utanför Neon). Standard: miljöns ankarlager och DATABASE_URL. */
export interface AdminTarget { store?: AnchorStore | null; url?: string }

/** Kontrollerar begäran och returnerar det normaliserade värdet. Kastar ett fel utan att visa värdet. */
function normalizedValue(kind: SuppressionKind, value: string): string {
  if (kind !== 'email' && kind !== 'phone') throw new Error('Typen måste vara email eller phone')
  const normalized = kind === 'email' ? normalizeSuppressionEmail(value) : normalizeSuppressionPhone(value)
  if (!normalized) throw new Error(kind === 'email' ? 'E-postadressen kunde inte tolkas' : 'Telefonnumret kunde inte tolkas')
  return normalized
}

function validate(req: SuppressionRequest): string {
  if (!REQUEST_REF.test(req.requestRef)) throw new Error('Ärendereferensen måste ha formen INV-ÅÅÅÅ-NNN')
  if (req.verifiedBy !== TEST_DRILL && !VERIFICATION_METHODS.includes(req.verifiedBy)) {
    throw new Error(`Verifieringssättet måste vara ett av: ${VERIFICATION_METHODS.join(', ')}`)
  }
  const drill = testDrillProblem(req)
  if (drill) throw new Error(drill)
  return normalizedValue(req.kind, req.value)
}

type Row = { value_hash: string; kind: 'email' | 'phone'; request_ref: string; verified_by: string; created_at: Date | string }

interface State {
  store: AnchorStore
  /** Databasens identitet (databaseIdentity), eller orsakskoden om den inte kunde avgöras */
  identity: string | null
  identityReason: string | null
  anchor: SuppressionAnchor | null
  etag: string | null
  dbId: string | null
  rows: Row[]
}

/** Läser ankaret (utan cache) och databasens läge. Kastar om ankaret finns men har fel form eller kontrollsumma. */
async function readState(client: PoolClient, target: AdminTarget): Promise<State> {
  const store = target.store === undefined ? anchorStore() : target.store
  if (!store) throw new Error('Inget ankarlager är konfigurerat för den här miljön – avbryter')
  const read = await store.read()
  const anchor = read ? parseAnchor(read.anchor) : null
  if (read && !anchor) throw new Error('Ankaret har fel form eller stämmer inte med sin kontrollsumma – avbryter')
  const { rows: states } = await client.query<{ db_id: string }>('SELECT db_id::text AS db_id FROM suppression_state')
  if (states.length > 1) throw new Error('suppression_state har mer än en rad – avbryter')
  const { rows } = await client.query<Row>('SELECT value_hash, kind, request_ref, verified_by, created_at FROM contact_suppressions')
  const { rows: [idRow] } = await client.query<IdentityRow>(`SELECT ${IDENTITY_SQL}`)
  const id = databaseIdentity(idRow, target.url)
  return { store, identity: 'identity' in id ? id.identity : null, identityReason: 'reason' in id ? id.reason : null, anchor, etag: read?.etag ?? null, dbId: states[0]?.db_id ?? null, rows }
}

/** Avvikelser mellan ankaret och databasen (orsakskoder). Tom lista = samma spärrlista. */
function differences(state: State): string[] {
  const { anchor } = state
  if (!anchor) return ['anchor_missing']
  const reasons: string[] = []
  if (!state.dbId) reasons.push('state_missing')
  else if (state.dbId !== anchor.dbId) reasons.push('db_mismatch')
  if (anchor.keyId !== suppressionKeyId()) reasons.push('key_mismatch')
  if (!state.identity) reasons.push(state.identityReason ?? 'identity_missing')
  else if (anchor.endpoint !== state.identity) reasons.push('identity_mismatch')
  if (suppressionDigest(state.rows) !== anchor.digest) reasons.push('digest_mismatch')
  return reasons
}

function requireConsistent(state: State): asserts state is State & { anchor: SuppressionAnchor; etag: string } {
  const reasons = differences(state)
  if (reasons.length) throw new Error(`Ankaret och databasen stämmer inte (${reasons.join(', ')}) – kör verify och reconcile först`)
}

const toEntry = (row: Row): AnchorEntry => ({
  value_hash: row.value_hash, kind: row.kind, request_ref: row.request_ref, verified_by: row.verified_by,
  created_at: new Date(row.created_at).toISOString(),
})

function withEntries(anchor: Omit<SuppressionAnchor, 'digest' | 'entries'>, entries: AnchorEntry[]): SuppressionAnchor {
  return { ...anchor, entries, digest: suppressionDigest(entries.filter(e => !e.withdrawn)) }
}

/** Kör fn i en transaktion med administratörslåset. Commit bara om fn returnerar commit: true. */
async function locked<T>(client: PoolClient, fn: () => Promise<{ result: T; commit: boolean }>): Promise<T> {
  await client.query('BEGIN')
  try {
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADMIN_LOCK])
    const { result, commit } = await fn()
    await client.query(commit ? 'COMMIT' : 'ROLLBACK')
    return result
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null)
    throw err
  }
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
 * Registrerar spärren, rensar sökhistoriken och uppdaterar ankaret (execute), eller räknar bara (torrkörning).
 * Kräver att ankaret och databasen stämmer överens innan något ändras.
 */
export async function addSuppression(client: PoolClient, req: SuppressionRequest, { execute, ...target }: { execute: boolean } & AdminTarget): Promise<SuppressionReport> {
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

  return locked(client, async () => {
    const state = await readState(client, target)
    requireConsistent(state)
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

    const added = (inserted ?? 0) > 0
    if (execute && added) {
      // Ankaret skrivs före COMMIT och bara om ingen annan har ändrat det (ifMatch)
      const entry: AnchorEntry = { value_hash: hash, kind: req.kind, request_ref: req.requestRef, verified_by: req.verifiedBy, created_at: new Date().toISOString() }
      await state.store.write(withEntries(state.anchor, [...state.anchor.entries.filter(e => e.value_hash !== hash), entry]), { ifMatch: state.etag })
    }
    return { result: { added, searchHistoryRows, customerCopies: { savedLeads, emailHistory, outbox, followUps, accounts: users.size } }, commit: execute }
  })
}

/** Återkallar en spärr efter beslut (ärendereferens krävs). Posten ligger kvar i ankaret som återkallad. */
export async function withdrawSuppression(client: PoolClient, req: { kind: SuppressionKind; value: string; requestRef: string }, { execute, ...target }: { execute: boolean } & AdminTarget): Promise<{ removed: boolean }> {
  if (!REQUEST_REF.test(req.requestRef)) throw new Error('Ärendereferensen måste ha formen INV-ÅÅÅÅ-NNN')
  const hash = suppressionHash(req.kind, normalizedValue(req.kind, req.value))!
  return locked(client, async () => {
    const state = await readState(client, target)
    requireConsistent(state)
    const { rowCount } = await client.query('DELETE FROM contact_suppressions WHERE value_hash = $1', [hash])
    const removed = (rowCount ?? 0) > 0
    if (execute && removed) {
      const entries = state.anchor.entries.map(e => e.value_hash === hash ? { ...e, withdrawn: { request_ref: req.requestRef, at: new Date().toISOString() } } : e)
      await state.store.write(withEntries(state.anchor, entries), { ifMatch: state.etag })
    }
    return { result: { removed }, commit: execute }
  })
}

export interface VerifyReport {
  /** true = ankaret och databasen stämmer; kontaktuppgifter lämnas ut */
  ok: boolean
  reasons: string[]
  anchorActive: number
  databaseRows: number
  /** Aktiva spärrar i ankaret som saknas i databasen (läggs tillbaka av reconcile) */
  missingInDatabase: number
  /** Rader i databasen som inte är aktiva i ankaret (raderas aldrig automatiskt) */
  extraInDatabase: number
}

/** Jämför ankaret och databasen utan att ändra något. Visar bara antal och orsakskoder. */
export async function verifySuppressions(client: PoolClient, target: AdminTarget = {}): Promise<VerifyReport> {
  const state = await readState(client, target)
  const active = new Set(state.anchor ? activeEntries(state.anchor).map(e => e.value_hash) : [])
  const inDb = new Set(state.rows.map(r => r.value_hash))
  const reasons = differences(state)
  return {
    ok: !reasons.length, reasons, anchorActive: active.size, databaseRows: inDb.size,
    missingInDatabase: Array.from(active).filter(h => !inDb.has(h)).length,
    extraInDatabase: Array.from(inDb).filter(h => !active.has(h)).length,
  }
}

/**
 * Första starten: skapar databasens identitet och ankaret. Bara om ankaret saknas – det skrivs aldrig över.
 * Finns spärrar eller en identitet i databasen krävs adoptExisting (efter manuell kontroll); inget raderas.
 */
export async function initSuppressions(client: PoolClient, { adoptExisting = false, ...target }: { adoptExisting?: boolean } & AdminTarget = {}): Promise<{ dbId: string; entries: number }> {
  return locked(client, async () => {
    const state = await readState(client, target)
    if (state.anchor) throw new Error('Ankaret finns redan – använd verify och reconcile')
    if (!state.identity) throw new Error(`Databasens identitet kunde inte avgöras (${state.identityReason}) – avbryter`)
    if ((state.dbId || state.rows.length) && !adoptExisting) {
      throw new Error('Databasen har redan en identitet eller spärrar men ankaret saknas – kontrollera manuellt och kör init med --adopt-existing')
    }
    const dbId = state.dbId ?? randomUUID()
    if (!state.dbId) await client.query('INSERT INTO suppression_state (db_id) VALUES ($1)', [dbId])
    const anchor = withEntries({ version: 1, dbId, endpoint: state.identity, keyId: suppressionKeyId() }, state.rows.map(toEntry))
    await state.store.write(anchor, { create: true })
    return { result: { dbId, entries: anchor.entries.length }, commit: true }
  })
}

export interface ReconcileReport {
  /** suppression_state återskapades från ankaret (databasen var återställd till en tid före init) */
  stateCreated: boolean
  /** Spärrar som lades tillbaka från ankaret */
  restored: number
  /** Återkallade spärrar som togs bort (bara med applyWithdrawals) */
  withdrawalsApplied: number
  /** Återkallade i ankaret men kvar i databasen – tas bara bort med applyWithdrawals */
  pendingWithdrawals: number
  /** Rader i databasen som saknas i ankaret: ärendereferenser för manuell kontroll (adopt eller withdraw) */
  unknownInDatabase: { count: number; requestRefs: string[] }
  /** true = ankaret och databasen stämmer efter körningen */
  consistent: boolean
}

/**
 * Återställer databasen mot ankaret efter en återställning eller ett avbrutet COMMIT. Lägger bara TILL spärrar från
 * ankaret. Raderar aldrig en spärr som inte uttryckligen är återkallad i ankaret, och då bara med applyWithdrawals.
 * Ändrar aldrig ankaret.
 */
export async function reconcileSuppressions(client: PoolClient, { execute, applyWithdrawals = false, ...target }: { execute: boolean; applyWithdrawals?: boolean } & AdminTarget): Promise<ReconcileReport> {
  return locked(client, async () => {
    const state = await readState(client, target)
    const { anchor } = state
    if (!anchor) throw new Error('Ankaret saknas – inget att återställa från. Kontrollera manuellt och kör init med --adopt-existing')
    if (anchor.keyId !== suppressionKeyId()) throw new Error('Fel spärrnyckel (fingeravtrycket stämmer inte med ankaret) – avbryter')
    if (!state.identity || anchor.endpoint !== state.identity) throw new Error('Ankaret hör till en annan databas (Neon-projekt, gren eller databas) – avbryter')
    if (state.dbId && state.dbId !== anchor.dbId) throw new Error('Ankaret hör till en annan databas (identitet) – kontrollera manuellt')

    const stateCreated = !state.dbId
    if (stateCreated) await client.query('INSERT INTO suppression_state (db_id) VALUES ($1)', [anchor.dbId])
    const inDb = new Map(state.rows.map(r => [r.value_hash, r]))
    const byHash = new Map(anchor.entries.map(e => [e.value_hash, e]))
    let restored = 0
    for (const entry of activeEntries(anchor)) {
      if (inDb.has(entry.value_hash)) continue
      await client.query(
        `INSERT INTO contact_suppressions (value_hash, kind, request_ref, verified_by, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (value_hash) DO NOTHING`,
        [entry.value_hash, entry.kind, entry.request_ref, entry.verified_by, entry.created_at])
      restored++
    }
    let withdrawalsApplied = 0
    let pendingWithdrawals = 0
    const unknown: Row[] = []
    for (const row of state.rows) {
      const entry = byHash.get(row.value_hash)
      if (entry && !entry.withdrawn) continue
      if (!entry) { unknown.push(row); continue }
      if (!applyWithdrawals) { pendingWithdrawals++; continue }
      await client.query('DELETE FROM contact_suppressions WHERE value_hash = $1', [row.value_hash])
      withdrawalsApplied++
    }
    return {
      result: {
        stateCreated, restored, withdrawalsApplied, pendingWithdrawals,
        unknownInDatabase: { count: unknown.length, requestRefs: Array.from(new Set(unknown.map(r => r.request_ref))).sort() },
        consistent: !unknown.length && !pendingWithdrawals,
      },
      commit: execute,
    }
  })
}

/**
 * Tar in spärrar som finns i databasen men saknas i ankaret, efter manuell kontroll mot ärenderegistret.
 * Bara rader med den angivna ärendereferensen. Raderar ingenting.
 */
export async function adoptSuppressions(client: PoolClient, { requestRef, ...target }: { requestRef: string } & AdminTarget): Promise<{ adopted: number }> {
  if (!REQUEST_REF.test(requestRef)) throw new Error('Ärendereferensen måste ha formen INV-ÅÅÅÅ-NNN')
  return locked(client, async () => {
    const state = await readState(client, target)
    const { anchor } = state
    if (!anchor || !state.etag) throw new Error('Ankaret saknas – kör init')
    const reasons = differences(state).filter(r => r !== 'digest_mismatch')
    if (reasons.length) throw new Error(`Ankaret och databasen stämmer inte (${reasons.join(', ')}) – avbryter`)
    const known = new Set(anchor.entries.filter(e => !e.withdrawn).map(e => e.value_hash))
    const adopt = state.rows.filter(r => r.request_ref === requestRef && !known.has(r.value_hash))
    if (adopt.length) {
      const hashes = new Set(adopt.map(r => r.value_hash))
      await state.store.write(withEntries(anchor, [...anchor.entries.filter(e => !hashes.has(e.value_hash)), ...adopt.map(toEntry)]), { ifMatch: state.etag })
    }
    return { result: { adopted: adopt.length }, commit: true }
  })
}
