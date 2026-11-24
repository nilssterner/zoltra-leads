import './alias'
import { Pool, type PoolClient } from 'pg'
import { initSuppressions, verifySuppressions, type VerifyReport } from '../lib/maintenance/suppression'
import { databaseEndpoint, databaseIdentity, IDENTITY_SQL, suppressionKeyConfigured, suppressionKeyId, type IdentityRow } from '../lib/leads/suppression'
import { blobAnchorStore, type AnchorStore } from '../lib/leads/suppressionAnchor'

// Byggkontroll för GDPR etapp 2 (docs/gdpr-invandningar.md). Körs av vercel-build före next build.
//   Preview-bygge av grenen stripe-preview: kör verify (bara läsning) mot Neon stripe-preview och Preview-lagret
//     med byggets egen OIDC-token och loggar status och orsakskoder. Bygget fortsätter bara om verify ger ok=true
//     och ankaret och databasen är helt synkroniserade (synchronized, buildAllowed), oavsett antal spärrar – varje
//     annat resultat eller fel avbryter bygget.
//   Alla andra byggen på Vercel (Production, andra grenar) avbryts utan kontroll. next.config.js stoppar
//   dessutom next build på Vercel utanför Preview för stripe-preview, även om byggkommandot har ändrats.
//   Lokalt (utan VERCEL) händer inget.
// Ingen init eller annan skrivning: databasen läses i en READ ONLY-transaktion och ankarlagret kan bara läsas.
// Undantag: engångskörningen av init (INIT_ONCE), se initFromEmpty.

/** Databasidentiteten (Neon-projekt, gren, databas) som servern ska rapportera – se databaseIdentity */
const PREVIEW_IDENTITY = 'neon:noisy-bar-83666831/br-broad-lake-b9847l48/neondb'
/** Känd Production-endpoint: avvisas redan före anslutningen */
const PRODUCTION_ENDPOINT = 'ep-proud-feather-b9f7me80'
/**
 * Engångskörning av init i Preview-bygget (GDPR etapp 2). Sätts till true i en enda, separat godkänd commit och
 * tillbaka till false direkt därefter. Gäller bara samma byggen som verify (Preview, stripe-preview, rätt identitet,
 * lager och nyckel) – aldrig lokalt eller i andra miljöer.
 */
const INIT_ONCE = false
const PREVIEW_BLOB_STORE_ID = 'store_AipKWjCJ4Q8vvnX8'

export function previewCheckMode(env: Record<string, string | undefined>): 'local' | 'verify' | 'block' {
  if (!env.VERCEL) return 'local'
  return env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === 'stripe-preview' ? 'verify' : 'block'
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

/** Bygget tillåts bara för Preview av stripe-preview när verify gav exakt det förväntade – aldrig efter init */
export function buildAllowed(mode: ReturnType<typeof previewCheckMode>, result: string): boolean {
  return mode === 'verify' && result === 'expected' && !INIT_ONCE
}

export async function verifyPreview(env: Record<string, string | undefined>): Promise<string> {
  if (env.BLOB_READ_WRITE_TOKEN) return 'static_blob_token'
  if (!env.VERCEL_OIDC_TOKEN) return 'oidc_token_missing'
  if (env.BLOB_STORE_ID?.trim() !== PREVIEW_BLOB_STORE_ID) return 'blob_store_mismatch'
  // Bara orsakskoden loggas – aldrig adressen, värdnamnet eller den faktiska endpointen
  if (!env.DATABASE_URL) return 'database_url_missing'
  const endpoint = databaseEndpoint(env.DATABASE_URL)
  if (!endpoint) return 'database_url_invalid'
  if (endpoint === PRODUCTION_ENDPOINT) return 'production_endpoint'
  if (!suppressionKeyConfigured()) return 'key_missing'
  console.log(`[suppression-check] Nyckelns fingeravtryck: ${suppressionKeyId().slice(0, 8)}…`)

  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1 })
  const client = await pool.connect()
  try {
    await client.query('BEGIN READ ONLY')
    // Identiteten som servern rapporterar (inga hemligheter): Preview, eller orsakskoden
    const { rows } = await client.query<IdentityRow>(`SELECT ${IDENTITY_SQL}`)
    const id = databaseIdentity(rows[0], env.DATABASE_URL)
    console.log(`[suppression-check] Databasidentitet: ${'reason' in id ? id.reason : id.identity === PREVIEW_IDENTITY ? 'stripe_preview' : 'identity_mismatch'}`)
    if (!('identity' in id) || id.identity !== PREVIEW_IDENTITY) return 'database_identity_mismatch'
    if (INIT_ONCE) {
      await client.query('ROLLBACK')
      return await initFromEmpty(client, blobAnchorStore({ storeId: PREVIEW_BLOB_STORE_ID }), env.DATABASE_URL)
    }
    const report = await verifySuppressions(client, {
      store: readOnly(blobAnchorStore({ storeId: PREVIEW_BLOB_STORE_ID })), url: env.DATABASE_URL,
    })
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

async function main() {
  const mode = previewCheckMode(process.env)
  if (mode === 'local') return
  if (mode === 'verify') {
    // Felmeddelanden skrivs inte ut (de kan innehålla adresser) – bara feltypen
    const result = await verifyPreview(process.env).catch((err: Error) => `error:${err?.constructor?.name ?? 'Error'}`)
    const labels: Record<string, string> = { expected: 'FÖRVÄNTAT (verify ok, ankare och databas synkroniserade)', init_ok: 'INIT KLAR (verify ok, 0 spärrar)' }
    console.log(`[suppression-check] Resultat: ${labels[result] ?? result}`)
    if (buildAllowed(mode, result)) {
      console.log('[suppression-check] Bygget tillåts: Preview stripe-preview, verify ok.')
      return
    }
  }
  console.error('[suppression-check] Bygget avbryts: GDPR etapp 2 är inte aktiverad för driftsättning.')
  process.exit(1)
}

if (require.main === module) void main()
