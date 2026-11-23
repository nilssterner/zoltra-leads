import { createHash } from 'crypto'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { BlobPreconditionFailedError, get, put } from '@vercel/blob'

// Externt ankare för spärrlistan (GDPR etapp 2, docs/gdpr-invandningar.md). Ankaret ligger utanför databasen och
// följer därför inte med vid en återställning av databasen. Det innehåller databasens identitet, nyckelns
// fingeravtryck, en kontrollsumma över de aktiva spärrarna och alla spärrar (även återkallade), så att spärrlistan
// kan återskapas. Inga kontaktuppgifter i klartext – bara HMAC-hashar.
//
// Lagring: privat Vercel Blob (ett lager per miljö, BLOB_STORE_ID) med OIDC – läst utan cache och skrivet med ifMatch
// (ETag) eller, vid init, bara om objektet inte finns. Ingen statisk token används. Utan ankarlager lämnas inga
// kontaktuppgifter ut (fail closed). Lokalt kan en fil användas (aldrig på Vercel) och i tester ett simulerat ankare.

export interface AnchorEntry {
  value_hash: string
  kind: 'email' | 'phone'
  request_ref: string
  verified_by: string
  created_at: string
  /** Satt om spärren har återkallats; posten finns kvar så att reconcile inte återskapar den */
  withdrawn?: { request_ref: string; at: string }
}

export interface SuppressionAnchor {
  version: 1
  /** suppression_state.db_id – databasen som ankaret hör till */
  dbId: string
  /** Databasens identitet: neon:<projekt>/<gren>/<databas> (lib/leads/suppression.ts, databaseIdentity) */
  endpoint: string
  /** Fingeravtryck av ZOLTRA_SUPPRESSION_KEY (lib/leads/suppression.ts) */
  keyId: string
  /** suppressionDigest över de aktiva posterna */
  digest: string
  entries: AnchorEntry[]
}

export interface AnchorStore {
  /** Senaste versionen, läst utan cache. Null om ankaret inte finns. */
  read(): Promise<{ anchor: unknown; etag: string } | null>
  /** Skriver ankaret. ifMatch: bara om ankaret är oförändrat. create: bara om det inte finns. Returnerar ny ETag. */
  write(anchor: SuppressionAnchor, condition: { ifMatch: string } | { create: true }): Promise<string>
}

/** Ankaret har ändrats av någon annan, eller finns redan vid create. Inget skrevs. */
export class AnchorConflictError extends Error {}

const HASH = /^(e1|p1):[0-9a-f]{64}$/
const KINDS = new Set(['email', 'phone'])

/**
 * Kontrollsumma över aktiva spärrar: sha256 av "kind:value_hash" sorterade bytevis och åtskilda med kommatecken.
 * Samma beräkning görs i databasen (COLLATE "C") – se ACTIVE_DIGEST_SQL.
 */
export function suppressionDigest(rows: { kind: string; value_hash: string }[]): string {
  const items = rows.map(r => `${r.kind}:${r.value_hash}`).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return createHash('sha256').update(items.join(','), 'utf8').digest('hex')
}

export const ACTIVE_DIGEST_SQL = `encode(sha256(convert_to(coalesce(string_agg(kind || ':' || value_hash, ',' ORDER BY kind || ':' || value_hash COLLATE "C"), ''), 'UTF8')), 'hex')`

export const activeEntries = (anchor: SuppressionAnchor) => anchor.entries.filter(e => !e.withdrawn)

/** Kontrollerar ankarets form och att dess kontrollsumma stämmer med dess egna poster. Null om något avviker. */
export function parseAnchor(value: unknown): SuppressionAnchor | null {
  if (!value || typeof value !== 'object') return null
  const a = value as Record<string, unknown>
  if (a.version !== 1 || typeof a.dbId !== 'string' || typeof a.endpoint !== 'string' || typeof a.keyId !== 'string'
    || typeof a.digest !== 'string' || !Array.isArray(a.entries)) return null
  const seen = new Set<string>()
  for (const e of a.entries as Record<string, unknown>[]) {
    if (!e || typeof e.value_hash !== 'string' || !HASH.test(e.value_hash) || !KINDS.has(e.kind as string)
      || (e.kind === 'email') !== e.value_hash.startsWith('e1:') || seen.has(e.value_hash)) return null
    seen.add(e.value_hash)
  }
  const anchor = value as SuppressionAnchor
  return suppressionDigest(activeEntries(anchor)) === anchor.digest ? anchor : null
}

// ─── Lagring ───────────────────────────────────────────────────────────────

const OVERRIDE = Symbol.for('zoltra.suppressionAnchorStore')
type Global = typeof globalThis & { [OVERRIDE]?: AnchorStore | null }

/** Bara i tester (NODE_ENV=test): ersätter ankarlagret med ett simulerat. */
export function setAnchorStoreForTests(store: AnchorStore | null): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('Bara i tester')
  ;(globalThis as Global)[OVERRIDE] = store
}

/**
 * Ankarlagret för den här miljön, eller null om inget finns (då lämnas inga kontaktuppgifter ut).
 * På Vercel: bara privat Blob via OIDC, aldrig en lokal fil eller ett simulerat ankare.
 */
export function anchorStore(): AnchorStore | null {
  if (process.env.VERCEL) {
    const storeId = process.env.BLOB_STORE_ID?.trim()
    return storeId ? blobAnchorStore({ storeId }) : null
  }
  const local = process.env.NODE_ENV !== 'production'
  // Ett simulerat ankare kan bara sättas i tester och används aldrig i ett produktionsbygge eller på Vercel
  const simulated = (globalThis as Global)[OVERRIDE]
  if (simulated !== undefined && local) return simulated
  if (process.env.NODE_ENV === 'test') return null
  const file = process.env.ZOLTRA_SUPPRESSION_ANCHOR_FILE
  if (file && local) return fileAnchorStore(file)
  return null
}

const etagOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32)

/** Simulerat ankare i minnet (tester). */
export function memoryAnchorStore(): AnchorStore & { text: string | null } {
  return {
    text: null,
    async read() { return this.text == null ? null : { anchor: JSON.parse(this.text), etag: etagOf(this.text) } },
    async write(anchor, condition) {
      if ('create' in condition ? this.text != null : this.text == null || etagOf(this.text) !== condition.ifMatch) throw new AnchorConflictError('Ankaret har ändrats')
      this.text = JSON.stringify(anchor)
      return etagOf(this.text)
    },
  }
}

/** Ankare i en lokal fil (lokal utveckling och det lokala administrationsskriptet – aldrig på Vercel). */
function fileAnchorStore(file: string): AnchorStore {
  return {
    async read() {
      if (!existsSync(file)) return null
      const text = readFileSync(file, 'utf8')
      return { anchor: JSON.parse(text), etag: etagOf(text) }
    },
    async write(anchor, condition) {
      const current = existsSync(file) ? readFileSync(file, 'utf8') : null
      if ('create' in condition ? current != null : current == null || etagOf(current) !== condition.ifMatch) throw new AnchorConflictError('Ankaret har ändrats')
      const text = JSON.stringify(anchor)
      writeFileSync(file, text, { flag: 'create' in condition ? 'wx' : 'w', mode: 0o600 })
      return etagOf(text)
    },
  }
}

export const ANCHOR_PATH = 'suppression-anchor.json'

/**
 * Privat Vercel Blob med OIDC (VERCEL_OIDC_TOKEN, eller oidcToken i administrationsskriptet) och angivet storeId.
 * Finns en statisk BLOB_READ_WRITE_TOKEN i miljön vägrar adaptern: SDK:n skulle annars kunna falla tillbaka på den
 * och nå ett annat lager. Alla fel kastas vidare – anroparen lämnar då inte ut något (fail closed).
 */
function blobAuth(storeId: string, oidcToken?: string) {
  return () => {
    if (process.env.BLOB_READ_WRITE_TOKEN) throw new Error('Statisk Blob-token i miljön – bara OIDC är tillåtet')
    return { storeId, ...(oidcToken ? { oidcToken } : {}) }
  }
}

export function blobAnchorStore({ storeId, oidcToken }: { storeId: string; oidcToken?: string }): AnchorStore {
  const auth = blobAuth(storeId, oidcToken)
  return {
    async read() {
      const result = await get(ANCHOR_PATH, { access: 'private', useCache: false, ...auth() })
      if (!result) return null
      if (result.statusCode !== 200 || result.blob.pathname !== ANCHOR_PATH) throw new Error('Oväntat svar från Blob')
      return { anchor: JSON.parse(await new Response(result.stream).text()), etag: result.blob.etag }
    },
    async write(anchor, condition) {
      const options = 'create' in condition ? { allowOverwrite: false } : { ifMatch: condition.ifMatch }
      try {
        const result = await put(ANCHOR_PATH, JSON.stringify(anchor), {
          access: 'private', contentType: 'application/json', addRandomSuffix: false, ...options, ...auth(),
        })
        if (result.pathname !== ANCHOR_PATH || !result.etag) throw new Error('Oväntat svar från Blob')
        return result.etag
      } catch (err) {
        if (err instanceof BlobPreconditionFailedError) throw new AnchorConflictError('Ankaret har ändrats')
        throw err
      }
    },
  }
}

// ─── Auditlogg utanför databasen ───────────────────────────────────────────
// Administrationsroutens auditposter (app/api/admin/suppressions) sparas också i miljöns privata Blob-lager, så att
// historiken överlever en återställning av databasen. Append-only: varje post är ett eget objekt med unikt namn och
// skrivs med allowOverwrite:false – en befintlig post kan aldrig skrivas över. Bara administratörs-id, åtgärd,
// ärendereferens, miljö, tidpunkt och resultat; aldrig värden, hashar eller nycklar.

export interface AuditStore {
  /** Skriver en ny post. Kastar om namnet redan finns eller skrivningen misslyckas. */
  append(name: string, record: object): Promise<void>
}

export const AUDIT_PREFIX = 'suppression-audit/'
const AUDIT_OVERRIDE = Symbol.for('zoltra.suppressionAuditStore')
type AuditGlobal = typeof globalThis & { [AUDIT_OVERRIDE]?: AuditStore | null }

/** Bara i tester (NODE_ENV=test): ersätter auditlagret med ett simulerat. */
export function setAuditStoreForTests(store: AuditStore | null): void {
  if (process.env.NODE_ENV !== 'test') throw new Error('Bara i tester')
  ;(globalThis as AuditGlobal)[AUDIT_OVERRIDE] = store
}

/** Auditlagret för den här miljön: på Vercel samma privata Blob-lager som ankaret (BLOB_STORE_ID). Annars null. */
export function auditStore(): AuditStore | null {
  if (process.env.VERCEL) {
    const storeId = process.env.BLOB_STORE_ID?.trim()
    return storeId ? blobAuditStore({ storeId }) : null
  }
  const simulated = (globalThis as AuditGlobal)[AUDIT_OVERRIDE]
  return simulated !== undefined && process.env.NODE_ENV !== 'production' ? simulated : null
}

/** Simulerat auditlager i minnet (tester): samma regel som Blob – ett befintligt namn skrivs aldrig över. */
export function memoryAuditStore(): AuditStore & { records: Map<string, string> } {
  return {
    records: new Map(),
    async append(name, record) {
      if (this.records.has(name)) throw new AnchorConflictError('Auditposten finns redan')
      this.records.set(name, JSON.stringify(record))
    },
  }
}

export function blobAuditStore({ storeId, oidcToken }: { storeId: string; oidcToken?: string }): AuditStore {
  const auth = blobAuth(storeId, oidcToken)
  return {
    async append(name, record) {
      const pathname = `${AUDIT_PREFIX}${name}`
      try {
        const result = await put(pathname, JSON.stringify(record), {
          access: 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false, ...auth(),
        })
        if (result.pathname !== pathname) throw new Error('Oväntat svar från Blob')
      } catch (err) {
        if (err instanceof BlobPreconditionFailedError) throw new AnchorConflictError('Auditposten finns redan')
        throw err
      }
    },
  }
}
