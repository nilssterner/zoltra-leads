import './alias'
import { Pool, type PoolClient } from 'pg'
import { initSuppressions, verifySuppressions, type VerifyReport } from '../lib/maintenance/suppression'
import { databaseEndpoint, databaseIdentity, IDENTITY_SQL, suppressionKeyConfigured, suppressionKeyId, type IdentityRow } from '../lib/leads/suppression'
import { blobAnchorStore, type AnchorStore } from '../lib/leads/suppressionAnchor'
import { PRODUCTION_ENABLED, PRODUCTION_ENDPOINT, SUPPRESSION_TARGETS } from '../lib/leads/suppressionTargets'

// Byggkontroll för GDPR etapp 2 (docs/gdpr-invandningar.md, docs/production-lansering.md). Körs av vercel-build
// före next build.
//   Preview-bygge av stripe-preview, och Production-bygge av main när lib/launch-gate.json aktiverar lanseringen:
//     kör verify (bara läsning) mot miljöns egen Neon-gren och eget Blob-lager (lib/leads/suppressionTargets.ts) med
//     byggets OIDC-token. Bygget fortsätter bara om verify ger ok=true och ankaret och databasen är helt
//     synkroniserade (synchronized, buildAllowed). Production kräver dessutom fastställt lager och fastställda
//     nyckelfingeravtryck för både Production och Preview, så att Preview-lager eller Preview-nyckel aldrig godtas.
//   Alla andra byggen på Vercel avbryts utan kontroll. next.config.js stoppar dessutom next build på Vercel utanför
//   samma miljöer, även om byggkommandot har ändrats.
//   Lokalt (utan VERCEL) händer inget.
// Ingen init eller annan skrivning: databasen läses i en READ ONLY-transaktion och ankarlagret kan bara läsas.
// Undantag: engångskörningen av init (INIT_ONCE), se initFromEmpty.

/**
 * Engångskörning av init i en miljös bygge (GDPR etapp 2). Sätts till 'preview' eller 'production' i en enda,
 * separat godkänd commit och tillbaka till null direkt därefter. Gäller bara samma byggen som verify (rätt miljö,
 * gren, identitet, lager och nyckel) – aldrig lokalt eller i andra miljöer. Ett bygge med init driftsätts aldrig.
 */
const INIT_ONCE: 'preview' | 'production' | null = 'production'

export type CheckMode = 'local' | 'preview' | 'production' | 'block'

export function checkMode(env: Record<string, string | undefined>): CheckMode {
  if (!env.VERCEL) return 'local'
  if (env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === SUPPRESSION_TARGETS.preview.gitRef) return 'preview'
  if (env.VERCEL_ENV === 'production' && env.VERCEL_GIT_COMMIT_REF === SUPPRESSION_TARGETS.production.gitRef && PRODUCTION_ENABLED) return 'production'
  return 'block'
}

/** Ankarlagret utan skrivning – verify ska aldrig skriva, och gör den det ändå stoppas den här. */
const readOnly = (store: AnchorStore): AnchorStore => ({
  read: () => store.read(),
  write: async () => { throw new Error('Skrivning är inte tillåten i byggkontrollen') },
})

const log = (label: string, r: VerifyReport | null) => console.log(r
  ? `[suppression-check] ${label}: ok=${r.ok} reasons=${r.reasons.join(',') || '-'} anchorActive=${r.anchorActive}`
    + ` databaseRows=${r.databaseRows} missingInDatabase=${r.missingInDatabase} extraInDatabase=${r.extraInDatabase}`
  : `[suppression-check] ${label}: kunde inte kontrolleras`)

/**
 * Init bara från exakt tomt läge: verify visar enbart anchor_missing, 0 spärrar i ankare och databas och ingen rad i
 * suppression_state. Aldrig adopt-existing; ankaret skapas bara om det inte finns (ingen överskrivning). initSuppressions
 * skriver databasraden och ankaret i samma transaktion och rullar tillbaka om Blob-skrivningen misslyckas. Därefter
 * verify. Bara orsakskoder och antal loggas.
 */
export async function initFromEmpty(client: PoolClient, store: AnchorStore, url?: string): Promise<string> {
  const before = await verifySuppressions(client, { store: readOnly(store), url })
  const { rows: [{ states }] } = await client.query<{ states: number }>('SELECT count(*)::int AS states FROM suppression_state')
  log('Före init', before)
  if (before.reasons.join(',') !== 'anchor_missing' || before.anchorActive !== 0 || before.databaseRows !== 0 || states !== 0) {
    return 'init_precondition_failed'
  }
  try {
    await initSuppressions(client, { adoptExisting: false, store, url })
  } catch (err) {
    log('Efter misslyckad init', await verifySuppressions(client, { store: readOnly(store), url }).catch(() => null))
    return `init_failed:${(err as Error)?.constructor?.name ?? 'Error'}`
  }
  const after = await verifySuppressions(client, { store: readOnly(store), url })
  log('Efter init', after)
  return after.ok && after.anchorActive === 0 && after.databaseRows === 0 ? 'init_ok' : 'init_unverified'
}

/** verify utan avvikelse: ok, inga orsaker och samma aktiva spärrar i ankaret som i databasen (0, 1 eller flera) */
export function synchronized(r: VerifyReport): boolean {
  return r.ok && !r.reasons.length && r.anchorActive === r.databaseRows && r.missingInDatabase === 0 && r.extraInDatabase === 0
}

/** Bygget tillåts bara för Preview eller aktiverad Production när verify gav exakt det förväntade – aldrig efter init */
export function buildAllowed(mode: CheckMode, result: string): boolean {
  return (mode === 'preview' || mode === 'production') && result === 'expected' && INIT_ONCE === null
}

/** Kontrollerna före anslutningen: OIDC, miljöns lager, databasadress och nyckel. Orsakskod eller null. */
export function precheck(env: Record<string, string | undefined>, name: 'preview' | 'production', keyIdPrefix: string): string | null {
  const target = SUPPRESSION_TARGETS[name]
  const preview = SUPPRESSION_TARGETS.preview
  if (env.BLOB_READ_WRITE_TOKEN) return 'static_blob_token'
  if (!env.VERCEL_OIDC_TOKEN) return 'oidc_token_missing'
  const store = env.BLOB_STORE_ID?.trim()
  if (!target.blobStoreId) return 'blob_store_unconfigured'
  if (name === 'production' && store === preview.blobStoreId) return 'preview_store_in_production'
  if (store !== target.blobStoreId) return 'blob_store_mismatch'
  // Bara orsakskoden loggas – aldrig adressen, värdnamnet eller den faktiska endpointen
  if (!env.DATABASE_URL) return 'database_url_missing'
  const endpoint = databaseEndpoint(env.DATABASE_URL)
  if (!endpoint) return 'database_url_invalid'
  if (name === 'preview' && endpoint === PRODUCTION_ENDPOINT) return 'production_endpoint'
  if (!keyIdPrefix) return 'key_missing'
  if (name === 'production') {
    // Production: båda fingeravtrycken måste vara fastställda, och Preview-nyckeln godtas aldrig
    if (!preview.keyIdPrefix) return 'preview_key_unpinned'
    if (keyIdPrefix === preview.keyIdPrefix) return 'preview_key_in_production'
    if (!target.keyIdPrefix) return 'key_unpinned'
  }
  if (target.keyIdPrefix && keyIdPrefix !== target.keyIdPrefix) return 'key_mismatch'
  return null
}

export async function verifyTarget(env: Record<string, string | undefined>, name: 'preview' | 'production'): Promise<string> {
  const keyIdPrefix = suppressionKeyConfigured() ? suppressionKeyId().slice(0, 8) : ''
  if (keyIdPrefix) console.log(`[suppression-check] Nyckelns fingeravtryck: ${keyIdPrefix}…`)
  const problem = precheck(env, name, keyIdPrefix)
  if (problem) return problem
  const target = SUPPRESSION_TARGETS[name]
  const storeId = target.blobStoreId!

  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1 })
  const client = await pool.connect()
  try {
    await client.query('BEGIN READ ONLY')
    // Identiteten som servern rapporterar (inga hemligheter): miljöns namn, eller orsakskoden
    const { rows } = await client.query<IdentityRow>(`SELECT ${IDENTITY_SQL}`)
    const id = databaseIdentity(rows[0], env.DATABASE_URL)
    const label = 'reason' in id ? id.reason : id.identity === target.identity ? (name === 'preview' ? 'stripe_preview' : 'production') : 'identity_mismatch'
    console.log(`[suppression-check] Databasidentitet: ${label}`)
    if (!('identity' in id) || id.identity !== target.identity) return 'database_identity_mismatch'
    if (INIT_ONCE === name) {
      await client.query('ROLLBACK')
      return await initFromEmpty(client, blobAnchorStore({ storeId }), env.DATABASE_URL)
    }
    const report = await verifySuppressions(client, { store: readOnly(blobAnchorStore({ storeId })), url: env.DATABASE_URL })
    console.log(`[suppression-check] ok=${report.ok} reasons=${report.reasons.join(',') || '-'} anchorActive=${report.anchorActive}`
      + ` databaseRows=${report.databaseRows} missingInDatabase=${report.missingInDatabase} extraInDatabase=${report.extraInDatabase}`)
    // Ankaret och databasen stämmer helt överens (oavsett antal spärrar). Allt annat är fel.
    return synchronized(report) ? 'expected' : 'unexpected'
  } finally {
    await client.query('ROLLBACK').catch(() => {})
    client.release()
    await pool.end()
  }
}

export const verifyPreview = (env: Record<string, string | undefined>) => verifyTarget(env, 'preview')

async function main() {
  const mode = checkMode(process.env)
  if (mode === 'local') return
  if (mode === 'preview' || mode === 'production') {
    // Felmeddelanden skrivs inte ut (de kan innehålla adresser) – bara feltypen
    const result = await verifyTarget(process.env, mode).catch((err: Error) => `error:${err?.constructor?.name ?? 'Error'}`)
    const labels: Record<string, string> = { expected: 'FÖRVÄNTAT (verify ok, ankare och databas synkroniserade)', init_ok: 'INIT KLAR (verify ok, 0 spärrar)' }
    console.log(`[suppression-check] Resultat (${mode}): ${labels[result] ?? result}`)
    if (buildAllowed(mode, result)) {
      console.log(`[suppression-check] Bygget tillåts: ${mode === 'preview' ? 'Preview stripe-preview' : 'Production main'}, verify ok.`)
      return
    }
  }
  console.error('[suppression-check] Bygget avbryts: GDPR etapp 2 är inte aktiverad för driftsättning.')
  process.exit(1)
}

if (require.main === module) void main()
