import { createHmac } from 'crypto'
import { queryOne } from '@/lib/db'
import { ACTIVE_DIGEST_SQL, anchorStore, parseAnchor } from '@/lib/leads/suppressionAnchor'
import { maskScbSavedLeads } from '@/lib/leads/scbChecks'
import { PRODUCTION_ENABLED, runtimeTarget } from '@/lib/leads/suppressionTargets'
import type { LeadResult } from '@/lib/types'

// Spärrade kontaktuppgifter (tabellen contact_suppressions): e-postadresser och telefonnummer som en registrerad person
// har invänt mot att de används för direktmarknadsföring (GDPR artikel 21.2–3). Zoltra lämnar då inte ut uppgiften
// någonstans: kontaktuppslag, sökhistorik, sparade leads, mejlhistorik, utkorg och export. Företaget visas som vanligt.
//
// - Listan innehåller bara HMAC-SHA256 av det normaliserade värdet. Nyckeln är ZOLTRA_SUPPRESSION_KEY, utan reserv i
//   andra hemligheter: byts eller försvinner nyckeln slutar listan att fungera (se docs/gdpr-invandningar.md).
// - Fail closed: saknas nyckeln eller kan listan inte läsas kastas SuppressionUnavailableError, och anroparen lämnar
//   inte ut några kontaktuppgifter.
// - Externt ankare (etapp 2, lib/leads/suppressionAnchor.ts): varje kontroll jämför ankaret – läst utan cache – med
//   databasens identitet och en kontrollsumma över alla aktiva spärrar. En återställd eller ändrad spärrlista, fel
//   nyckel eller fel databas stoppar utlämningen tills administratören har kört reconcile.
// - Värden, hashar och nyckeln loggas aldrig.

export type SuppressionKind = 'email' | 'phone'

/** Spärrlistan kan inte kontrolleras (nyckel saknas eller databasfel). Inga kontaktuppgifter får lämnas ut. */
export class SuppressionUnavailableError extends Error {}

const MIN_KEY_LENGTH = 32

export function suppressionKeyConfigured(): boolean {
  return (process.env.ZOLTRA_SUPPRESSION_KEY ?? '').length >= MIN_KEY_LENGTH
}

function suppressionKey(): string {
  const key = process.env.ZOLTRA_SUPPRESSION_KEY ?? ''
  if (key.length < MIN_KEY_LENGTH) throw new SuppressionUnavailableError('ZOLTRA_SUPPRESSION_KEY saknas eller är för kort')
  return key
}

/** Nyckelns fingeravtryck (16 hex-tecken). Avslöjar inte nyckeln, men visar om två miljöer har exakt samma nyckel. */
export function suppressionKeyId(): string {
  return createHmac('sha256', suppressionKey()).update('zoltra-suppression:key-check:v1').digest('hex').slice(0, 16)
}

/** Databasens endpoint ur DATABASE_URL: Neons endpoint-id (utan -pooler), annars värdnamnet. Inget annat läses. */
export function databaseEndpoint(url = process.env.DATABASE_URL): string | null {
  try {
    const host = new URL(url ?? '').hostname
    const first = host.split('.')[0]
    return first.startsWith('ep-') ? first.replace(/-pooler$/, '') : host || null
  } catch {
    return null
  }
}

// Databasens identitet (GDPR etapp 2): Neons projekt, gren och databasnamn, rapporterade av servern. Grenen är stabil
// även om Neon byter compute (endpoint). Klientstyrda värden godtas inte: neon.* måste vara riktiga serverinställningar
// (finns i pg_settings, med en källa som klienten inte styr). En platshållare satt via anslutningens options eller SET
// syns inte i pg_settings och räknas därför inte.
const TRUSTED_SOURCES = `'default', 'environment variable', 'configuration file', 'command line', 'global', 'override'`
export const IDENTITY_SQL = `current_database() AS db_name,
  current_setting('neon.project_id', true) AS neon_project,
  current_setting('neon.branch_id', true) AS neon_branch,
  (SELECT count(*)::int FROM pg_settings WHERE name IN ('neon.project_id', 'neon.branch_id') AND source IN (${TRUSTED_SOURCES})) AS neon_trusted`

export interface IdentityRow { db_name: string; neon_project: string | null; neon_branch: string | null; neon_trusted: number | string }

/**
 * neon:<projekt>/<gren>/<databas>. Utanför Neon (lokalt och i tester) local:<värd>/<databas> – aldrig på Vercel, där
 * saknad identitet stoppar (fail closed). Returnerar annars en orsakskod. Inga hemligheter ingår.
 */
export function databaseIdentity(row: IdentityRow, url = process.env.DATABASE_URL): { identity: string } | { reason: string } {
  if (row.neon_project || row.neon_branch) {
    if (Number(row.neon_trusted) !== 2) return { reason: 'identity_untrusted' }
    if (!/^[a-z0-9-]{1,64}$/.test(row.neon_project ?? '') || !/^br-[a-z0-9-]{1,64}$/.test(row.neon_branch ?? '')) return { reason: 'identity_invalid' }
    return { identity: `neon:${row.neon_project}/${row.neon_branch}/${row.db_name}` }
  }
  if (process.env.VERCEL) return { reason: 'identity_missing' }
  const host = databaseEndpoint(url)
  return host ? { identity: `local:${host}/${row.db_name}` } : { reason: 'identity_missing' }
}

/** E-post: utan mailto:, trimmad och med gemener. +taggar behålls – spärren gäller exakt den adress personen har. */
export function normalizeSuppressionEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().replace(/^mailto:/i, '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

/**
 * Telefon: svenska nummer i nationellt format med inledande 0, utländska som +landskod och nummer.
 *   "+46 515 12 34 56", "0046 515 12 34 56", "+46 (0)515-12 34 56" och "0515-12 34 56" blir "0515123456".
 * Null om numret inte går att tolka (för kort, för långt eller okänt format).
 */
export function normalizeSuppressionPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().replace(/\(0\)/g, '')
  let digits = text.replace(/\D/g, '')
  if (text.startsWith('+')) digits = `00${digits}`
  if (digits.startsWith('0046')) digits = `0${digits.slice(4).replace(/^0/, '')}`
  else if (digits.startsWith('00')) {
    const international = digits.slice(2)
    return /^[1-9]\d{6,14}$/.test(international) ? `+${international}` : null
  }
  return /^0[1-9]\d{6,9}$/.test(digits) ? digits : null
}

function normalize(kind: SuppressionKind, value: unknown): string | null {
  return kind === 'email' ? normalizeSuppressionEmail(value) : normalizeSuppressionPhone(value)
}

/** Hash för spärrlistan, eller null om värdet inte går att tolka. Kastar SuppressionUnavailableError utan nyckel. */
export function suppressionHash(kind: SuppressionKind, value: unknown): string | null {
  const normalized = normalize(kind, value)
  if (!normalized) return null
  const digest = createHmac('sha256', suppressionKey()).update(`zoltra-suppression:v1:${kind}:${normalized}`).digest('hex')
  return `${kind === 'email' ? 'e1' : 'p1'}:${digest}`
}

export interface SuppressionCheck {
  /** Är värdet spärrat? Bara värden som fanns med när kontrollen skapades. */
  has(kind: SuppressionKind, value: unknown): boolean
}

const NOTHING_SUPPRESSED: SuppressionCheck = { has: () => false }

/**
 * Kontrollerar värdena mot spärrlistan med en databasfråga. Utan värden att kontrollera behövs varken nyckel eller
 * databas. Kastar SuppressionUnavailableError om nyckeln saknas eller listan inte kan läsas.
 */
export async function loadSuppressions(values: [SuppressionKind, unknown][]): Promise<SuppressionCheck> {
  const hashes = new Map<string, string>()
  for (const [kind, value] of values) {
    const normalized = normalize(kind, value)
    if (normalized && !hashes.has(`${kind}:${normalized}`)) hashes.set(`${kind}:${normalized}`, suppressionHash(kind, value)!)
  }
  if (!hashes.size) return NOTHING_SUPPRESSED
  const suppressed = await verifiedHits(Array.from(hashes.values()))
  return {
    has(kind, value) {
      const normalized = normalize(kind, value)
      const hash = normalized ? hashes.get(`${kind}:${normalized}`) : undefined
      return hash != null && suppressed.has(hash)
    },
  }
}

// Databasens identitet (db_id och Neon-identiteten), kontrollsumma och träffar i en och samma fråga – samma ögonblicksbild, så att en
// återställning inte kan ske mellan kontrollen och uppslaget.
const GATE_SQL = `SELECT
  (SELECT count(*) FROM suppression_state) AS states,
  (SELECT db_id::text FROM suppression_state LIMIT 1) AS db_id,
  ${IDENTITY_SQL},
  (SELECT ${ACTIVE_DIGEST_SQL} FROM contact_suppressions) AS digest,
  ARRAY(SELECT value_hash FROM contact_suppressions WHERE value_hash = ANY($1::text[])) AS hits`

/**
 * På Vercel: bara miljöns egen databas och lager (lib/leads/suppressionTargets.ts) – aldrig en annan miljös, och
 * Production bara när lanseringen är aktiverad. Orsakskod eller null; utanför Vercel (lokalt, tester) alltid null.
 */
export function environmentMismatch(identity: string, env: Record<string, string | undefined> = process.env): string | null {
  if (!env.VERCEL) return null
  const target = runtimeTarget(env)
  if (!target) return 'target_unknown'
  if (target.name === 'production' && !PRODUCTION_ENABLED) return 'production_not_enabled'
  if (identity !== target.identity) return 'target_identity_mismatch'
  if (!target.blobStoreId || env.BLOB_STORE_ID?.trim() !== target.blobStoreId) return 'target_store_mismatch'
  return null
}

/**
 * Spärrade hashar bland de givna, efter kontroll mot ankaret. Ingen cache: ankaret läses och databasen frågas vid
 * varje anrop. Kastar SuppressionUnavailableError vid minsta avvikelse; loggen visar bara orsakskoden.
 */
async function verifiedHits(candidates: string[]): Promise<Set<string>> {
  const fail = (reason: string): never => {
    console.error('[zoltra] Spärrlistan kunde inte kontrolleras:', reason)
    throw new SuppressionUnavailableError('Spärrlistan kunde inte kontrolleras')
  }
  const store = anchorStore() ?? fail('anchor_store_missing')
  const read = await store.read().catch(() => fail('anchor_unreadable')) ?? fail('anchor_missing')
  const anchor = parseAnchor(read.anchor) ?? fail('anchor_invalid')
  if (anchor.keyId !== suppressionKeyId()) fail('key_mismatch')
  const row = await queryOne<{ states: string; db_id: string | null; digest: string; hits: string[] } & IdentityRow>(GATE_SQL, [candidates])
    .catch((err: Error) => fail(`db_error:${err?.name ?? 'okänt'}`))
  const id = row ? databaseIdentity(row) : { reason: 'identity_missing' }
  if ('reason' in id) fail(id.reason)
  else if (id.identity !== anchor.endpoint) fail('identity_mismatch')
  const targetProblem = 'identity' in id ? environmentMismatch(id.identity) : null
  if (targetProblem) fail(targetProblem)
  if (!row || Number(row.states) !== 1) fail('state_missing')
  if (row!.db_id !== anchor.dbId) fail('db_mismatch')
  if (row!.digest !== anchor.digest) fail('digest_mismatch')
  return new Set(row!.hits)
}

// ─── Maskering av sparade uppgifter ────────────────────────────────────────

type FieldMap = Record<string, SuppressionKind>

/** Fälten i ett objekt som ska kontrolleras, t.ex. { email: 'email', phone: 'phone' }. */
function fieldValues(rows: object[], fields: FieldMap): [SuppressionKind, unknown][] {
  return rows.flatMap(row => Object.entries(fields).map(([field, kind]) => [kind, (row as Record<string, unknown>)[field]] as [SuppressionKind, unknown]))
}

/** Tomt värde av samma slag som originalet (null förblir null, annars tom sträng). */
const emptied = (value: unknown) => (value == null ? value : '')

export type WithSuppressed<T> = T & { suppressed?: SuppressionKind[] }

/**
 * Döljer spärrade kontaktuppgifter i sparade poster (sparade leads, utkorg). Fältet töms bara i svaret – inget i
 * databasen ändras – och posten får suppressed med typerna som dolts. Kan listan inte kontrolleras töms alla
 * kontaktfält och hidden blir true (fail closed).
 */
export async function maskRecords<T extends object>(rows: T[], fields: FieldMap): Promise<{ rows: WithSuppressed<T>[]; hidden: boolean }> {
  let check: SuppressionCheck | null
  try {
    check = await loadSuppressions(fieldValues(rows, fields))
  } catch (err) {
    if (!(err instanceof SuppressionUnavailableError)) throw err
    check = null
  }
  const masked = rows.map(row => {
    const copy = { ...row } as Record<string, unknown>
    const suppressed: SuppressionKind[] = []
    for (const [field, kind] of Object.entries(fields)) {
      const value = copy[field]
      if (value == null || value === '') continue
      if (!check) copy[field] = emptied(value)
      else if (check.has(kind, value)) {
        copy[field] = emptied(value)
        if (!suppressed.includes(kind)) suppressed.push(kind)
      }
    }
    if (suppressed.length) copy.suppressed = suppressed
    return copy as WithSuppressed<T>
  })
  return { rows: masked, hidden: !check }
}

/** Sparade leads (lead_contacts): spärrad e-post och telefon döljs i svaret. Raden i databasen ändras inte. */
export async function maskSavedLeads<T extends { email: string; phone: string; place_id?: string | null; source?: string | null }>(rows: T[]): Promise<{ leads: WithSuppressed<T>[]; hidden: boolean }> {
  const { rows: leads, hidden } = await maskRecords(rows, { email: 'email', phone: 'phone' })
  // Därefter SCB:s spärrstatus för SCB-leads (lib/leads/scbChecks.ts) – båda måste tillåta uppgiften
  return { leads: await maskScbSavedLeads(leads), hidden }
}

/** Sökresultat (LeadResult): spärrad telefon eller e-post töms och får status 'suppressed'. */
export async function maskLeadResults<T extends Pick<LeadResult, 'phone' | 'email'>>(leads: T[]): Promise<{ leads: T[]; hidden: boolean }> {
  const { rows, hidden } = await maskRecords(leads, { phone: 'phone', email: 'email' })
  return {
    hidden,
    leads: rows.map(({ suppressed, ...lead }) => ({
      ...lead,
      ...(suppressed?.includes('phone') ? { phoneStatus: 'suppressed' as const, phoneSource: undefined, phoneScope: undefined } : {}),
      ...(suppressed?.includes('email') ? { emailStatus: 'suppressed' as const, emailSource: undefined, emailScope: undefined } : {}),
    }) as unknown as T),
  }
}

const SUPPRESSED_FIELD = { value: null, status: 'suppressed' as const }

type StoredField = { value?: unknown; registeredValue?: unknown; [key: string]: unknown }

/**
 * Kontaktuppgifter sparade i sökhistoriken (lead_searches.contacts, samma form som kontaktuppslagets svar).
 * Spärrad telefon eller e-post ersätts med status 'suppressed'; en spärrad registeredValue tas bort.
 * Kan listan inte kontrolleras returneras inga sparade kontaktuppgifter alls (fail closed).
 */
export async function maskStoredContacts(contacts: Record<string, unknown>): Promise<{ contacts: Record<string, unknown>; hidden: boolean }> {
  const entries = Object.entries(contacts ?? {})
  const field = (entry: unknown, name: 'phone' | 'email') => ((entry as Record<string, unknown> | null)?.[name] ?? null) as StoredField | null
  const values: [SuppressionKind, unknown][] = entries.flatMap(([, entry]) => [
    ['phone', field(entry, 'phone')?.value],
    ['email', field(entry, 'email')?.value],
    ['email', field(entry, 'email')?.registeredValue],
  ] as [SuppressionKind, unknown][])
  let check: SuppressionCheck
  try {
    check = await loadSuppressions(values)
  } catch (err) {
    if (err instanceof SuppressionUnavailableError) return { contacts: {}, hidden: true }
    throw err
  }
  const masked = Object.fromEntries(entries.map(([id, entry]) => {
    if (!entry || typeof entry !== 'object') return [id, entry]
    const copy = { ...(entry as Record<string, unknown>) }
    const phone = field(entry, 'phone')
    const email = field(entry, 'email')
    if (phone && check.has('phone', phone.value)) copy.phone = SUPPRESSED_FIELD
    if (email) {
      const { registeredValue, ...rest } = email
      const keepRegistered = registeredValue != null && !check.has('email', registeredValue)
      copy.email = check.has('email', email.value) ? SUPPRESSED_FIELD : keepRegistered ? email : rest
    }
    return [id, copy]
  }))
  return { contacts: masked, hidden: false }
}
