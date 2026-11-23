import './alias'
import { Pool } from 'pg'
import { verifySuppressions } from '../lib/maintenance/suppression'
import { databaseEndpoint, databaseIdentity, IDENTITY_SQL, suppressionKeyConfigured, suppressionKeyId, type IdentityRow } from '../lib/leads/suppression'
import { blobAnchorStore, type AnchorStore } from '../lib/leads/suppressionAnchor'

// Tillfällig byggkontroll för GDPR etapp 2 (docs/gdpr-invandningar.md). Körs av vercel-build före next build.
//   Preview-bygge av grenen stripe-preview: kör verify (bara läsning) mot Neon stripe-preview och Preview-lagret
//     med byggets egen OIDC-token, loggar status och orsakskoder och avbryter sedan alltid bygget.
//   Alla andra byggen på Vercel avbryts utan kontroll, så etapp 2 driftsätts inte ännu. next.config.js stoppar
//   dessutom varje next build på Vercel, även om byggkommandot har ändrats.
//   Lokalt (utan VERCEL) händer inget.
// Ingen init eller annan skrivning: databasen läses i en READ ONLY-transaktion och ankarlagret kan bara läsas.

/** Databasidentiteten (Neon-projekt, gren, databas) som servern ska rapportera – se databaseIdentity */
const PREVIEW_IDENTITY = 'neon:noisy-bar-83666831/br-broad-lake-b9847l48/neondb'
/** Känd Production-endpoint: avvisas redan före anslutningen */
const PRODUCTION_ENDPOINT = 'ep-proud-feather-b9f7me80'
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

async function verifyPreview(env: NodeJS.ProcessEnv): Promise<string> {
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
    const report = await verifySuppressions(client, {
      store: readOnly(blobAnchorStore({ storeId: PREVIEW_BLOB_STORE_ID })), url: env.DATABASE_URL,
    })
    console.log(`[suppression-check] ok=${report.ok} reasons=${report.reasons.join(',') || '-'} anchorActive=${report.anchorActive}`
      + ` databaseRows=${report.databaseRows} missingInDatabase=${report.missingInDatabase} extraInDatabase=${report.extraInDatabase}`)
    const expected = report.reasons.join(',') === 'anchor_missing' && report.anchorActive === 0 && report.databaseRows === 0
    return expected ? 'expected' : 'unexpected'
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
    console.log(`[suppression-check] Resultat: ${result === 'expected' ? 'FÖRVÄNTAT (anchor_missing, 0 spärrar)' : result}`)
  }
  console.error('[suppression-check] Bygget avbryts: GDPR etapp 2 är inte aktiverad för driftsättning.')
  process.exit(1)
}

if (require.main === module) void main()
