import { pool } from '@/lib/db'

// SCB-uppgifter sparas i högst 30 dagar (uppgift från ägaren: SCB har godkänt kommersiell användning och lagring i
// högst 30 dagar; se docs/legal-review-2026.md, avsnitt 9–10). Rensningen görs efter 28 dagar räknat från FÖRSTA
// lagringen. Marginalen: en post som passerar gränsen strax efter en körning rensas av nästa (upp till cirka 25 timmar
// senare, eftersom Vercel Hobby kan starta ett dagligt jobb när som helst under timmen), och Neons
// återställningshistorik (6 timmar) ska också rymmas: 28 d + 25 h + 6 h ≈ 29 d 7 h < 30 d.
// Nytt sparande eller den dagliga spärrkontrollen förlänger aldrig tiden (scb_stored_at kan inte ändras, migrering 29).
//
// Vad som rensas:
// - Sparade SCB-leads: alla registeruppgifter (namn, e-post, företag, webbplats, telefon, adress, bransch,
//   storleksklass, kontaktmetadata och arbetsställenumret i place_id). Kundens egna uppgifter – status, anteckningar
//   och uppföljningsdatum – behålls. Leadet visas därefter som "Registeruppgifter borttagna".
// - Mejlhistorik med mottagare från SCB: hela posten raderas, eftersom de genererade texterna innehåller mottagarens
//   namn. Äldre poster utan källa (scb_data NULL) räknas som SCB när de innehåller mottagaruppgifter.
// - Spärrkontroller (scb_workplace_checks) för arbetsställen som inte längre finns i ett sparat SCB-lead.
// - Sökhistoriken gallras separat efter samma antal dagar (lib/leadSearches.ts).
// Rensningen ändrar aldrig krediter, abonnemang eller betalningar och är idempotent. Samtidiga körningar hindras med
// ett transaktionslås (pg_try_advisory_xact_lock); en körning som inte får låset gör ingenting.

export const SCB_RETENTION_DAYS = 28

/** Låsnyckel för rensningen (godtyckligt men fast tal, unikt i Zoltra) */
const LOCK_KEY = 290_301

export interface ScbPurgeResult extends Record<string, number | boolean> {
  /** false: en annan körning pågick (inget gjordes) */
  ran: boolean
  leads: number
  emailHistory: number
  workplaceChecks: number
}

const PROSPECT_FIELDS = ['prospectName', 'prospectEmail', 'prospectWebsite', 'prospectIndustry'] as const

export async function purgeExpiredScbData(): Promise<ScbPurgeResult> {
  if (!pool) return { ran: false, leads: 0, emailHistory: 0, workplaceChecks: 0 }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: lock } = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_xact_lock($1) AS ok', [LOCK_KEY])
    if (!lock[0]?.ok) {
      await client.query('ROLLBACK')
      return { ran: false, leads: 0, emailHistory: 0, workplaceChecks: 0 }
    }
    const cutoff = `NOW() - INTERVAL '${SCB_RETENTION_DAYS} days'`
    const leads = await client.query(
      `UPDATE lead_contacts SET name = '', email = '', company = '', website = '', phone = '', address = '',
         industry = NULL, size_class = NULL, contact_meta = NULL, place_id = NULL, scb_purged_at = NOW(), updated_at = NOW()
       WHERE source = 'scb' AND scb_purged_at IS NULL AND COALESCE(scb_stored_at, created_at) < ${cutoff}`
    )
    const hasProspect = PROSPECT_FIELDS.map(f => `COALESCE(form_data->>'${f}', '') <> ''`).join(' OR ')
    const history = await client.query(
      `DELETE FROM email_generations WHERE created_at < ${cutoff}
         AND (scb_data IS TRUE OR (scb_data IS NULL AND (${hasProspect})))`
    )
    const checks = await client.query(
      `DELETE FROM scb_workplace_checks c WHERE NOT EXISTS (
         SELECT 1 FROM lead_contacts l WHERE l.source = 'scb' AND l.scb_purged_at IS NULL AND l.place_id = 'scb:' || c.cfar_nr::text)`
    )
    await client.query('COMMIT')
    return { ran: true, leads: leads.rowCount ?? 0, emailHistory: history.rowCount ?? 0, workplaceChecks: checks.rowCount ?? 0 }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null)
    throw err
  } finally {
    client.release()
  }
}
