import './alias'
import { createHash } from 'crypto'
import { Pool } from 'pg'
import { verifySuppressions } from '../lib/maintenance/suppression'
import { databaseEndpoint, suppressionKeyConfigured, suppressionKeyId } from '../lib/leads/suppression'
import { blobAnchorStore, type AnchorStore } from '../lib/leads/suppressionAnchor'

// Tillfällig byggkontroll för GDPR etapp 2 (docs/gdpr-invandningar.md). Körs av vercel-build före next build.
//   Preview-bygge av grenen stripe-preview: kör verify (bara läsning) mot Neon stripe-preview och Preview-lagret
//     med bygget egen OIDC-token, loggar status och orsakskoder och avbryter sedan alltid bygget.
//   Alla andra byggen på Vercel avbryts utan kontroll, så etapp 2 driftsätts inte ännu. next.config.js stoppar
//   dessutom varje next build på Vercel, även om byggkommandot har ändrats.
//   Lokalt (utan VERCEL) händer inget.
// Ingen init eller annan skrivning: databasen läses i en READ ONLY-transaktion och ankarlagret kan bara läsas.

const PREVIEW_ENDPOINT = 'ep-bitter-sound-b9h6ltgt'
const PREVIEW_DATABASE = 'neondb'
/** Bara för diagnostiken: känd Production-endpoint, godtas aldrig */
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

/** Kort, icke-reversibelt fingeravtryck (sha256, 8 tecken) – jämförs lokalt mot kända id:n i Neon-konsolen */
const fingerprint = (value: string | null | undefined) => value ? createHash('sha256').update(value).digest('hex').slice(0, 8) : '-'

/**
 * Tillfällig diagnostik vid okänd endpoint: vilken Neon-databas DATABASE_URL tillhör. Bara fingeravtryck av id:n och
 * antal sparade leads loggas – aldrig adress, värdnamn, användare, id i klartext eller innehåll. Bara läsning.
 */
async function identifyDatabase(url: string, endpoint: string): Promise<void> {
  const pool = new Pool({ connectionString: url, max: 1 })
  const client = await pool.connect()
  try {
    await client.query('BEGIN READ ONLY')
    const { rows: [r] } = await client.query<{ project: string | null; branch: string | null; endpoint: string | null; leads: number | null }>(
      `SELECT current_setting('neon.project_id', true) AS project, current_setting('neon.branch_id', true) AS branch,
              current_setting('neon.endpoint_id', true) AS endpoint,
              CASE WHEN to_regclass('lead_contacts') IS NULL THEN NULL ELSE (SELECT count(*)::int FROM lead_contacts) END AS leads`)
    console.log(`[suppression-check] Databasidentitet: endpoint=${fingerprint(endpoint)} project=${fingerprint(r.project)}`
      + ` branch=${fingerprint(r.branch)} endpointSql=${fingerprint(r.endpoint)} leads=${r.leads ?? '-'}`)
    // Neons projekt-id i klartext (ingen hemlighet, ger ingen åtkomst) – bara om det har id-format
    console.log(`[suppression-check] Neon-projekt: ${r.project && /^[a-z0-9-]{1,64}$/.test(r.project) ? r.project : 'project_id_unavailable'}`)
  } finally {
    await client.query('ROLLBACK').catch(() => {})
    client.release()
    await pool.end()
  }
}

async function verifyPreview(env: NodeJS.ProcessEnv): Promise<string> {
  if (env.BLOB_READ_WRITE_TOKEN) return 'static_blob_token'
  if (!env.VERCEL_OIDC_TOKEN) return 'oidc_token_missing'
  if (env.BLOB_STORE_ID?.trim() !== PREVIEW_BLOB_STORE_ID) return 'blob_store_mismatch'
  // Bara orsakskoden loggas – aldrig adressen, värdnamnet eller den faktiska endpointen
  if (!env.DATABASE_URL) return 'database_url_missing'
  const endpoint = databaseEndpoint(env.DATABASE_URL)
  if (!endpoint) return 'database_url_invalid'
  // Bara en klass loggas (ingen anslutning öppnas för detta): rätt endpoint, annan Neon-endpoint eller annan värd
  const kind = endpoint === PREVIEW_ENDPOINT ? 'stripe_preview' : endpoint === PRODUCTION_ENDPOINT ? 'production_endpoint'
    : endpoint.startsWith('ep-') ? 'unknown_neon_endpoint' : 'non_neon_host'
  console.log(`[suppression-check] Databasendpoint: ${kind}`)
  if (endpoint !== PREVIEW_ENDPOINT) {
    await identifyDatabase(env.DATABASE_URL, endpoint).catch((err: Error) =>
      console.log(`[suppression-check] Databasidentitet: error:${err?.constructor?.name ?? 'Error'}`))
    return 'database_endpoint_mismatch'
  }
  if (!suppressionKeyConfigured()) return 'key_missing'
  console.log(`[suppression-check] Nyckelns fingeravtryck: ${suppressionKeyId().slice(0, 8)}…`)

  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1 })
  const client = await pool.connect()
  try {
    await client.query('BEGIN READ ONLY')
    const { rows } = await client.query<{ db: string }>('SELECT current_database() AS db')
    if (rows[0].db !== PREVIEW_DATABASE) return 'database_mismatch'
    const report = await verifySuppressions(client, {
      store: readOnly(blobAnchorStore({ storeId: PREVIEW_BLOB_STORE_ID })), endpoint: PREVIEW_ENDPOINT,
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
