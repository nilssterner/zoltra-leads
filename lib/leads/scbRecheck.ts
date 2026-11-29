import { query, queryOne } from '@/lib/db'
import { getWorkplaceBlocks, ScbError } from '@/lib/leads/scb'
import { recordWorkplaceCheck } from '@/lib/leads/scbChecks'

// Omkontroll av SCB:s spärrar för sparade SCB-leads (docs/scb-integration.md). Körs av /api/cron/scb-recheck.
// Unika cfarNr i lead_contacts ("scb:<cfarNr>"): saknad status först, sedan äldsta kontroll; bara de som är äldre än
// RECHECK_AFTER. Uppslaget utan /full hämtar bara spärrkoderna och går genom SCB-adapterns gemensamma kö (5/s).
// Fel, 429 och tidsgräns ändrar inget – tidigare status och tidpunkt behålls, så uppgifterna döljs när kontrollen blir
// äldre än 14 dagar (lib/leads/scbChecks.ts). Bara ett verifierat svar eller 404 sparas. Vid 429 avbryts körningen.
// En körning i taget (lås i api_rate_limits). Loggar och svar innehåller bara antal.

const RECHECK_AFTER = '7 days'
const BACKLOG_AFTER = '10 days'
/** Nya uppslag startas inte när mindre än så här återstår av budgeten (ett uppslag har 15 s tidsgräns) */
const LOOKUP_RESERVE_MS = 20_000
const LOCK_KEY = 'lock:scb-recheck'

export interface RecheckResult { checked: number; failed: number; staleOver10Days: number; stoppedEarly: boolean; busy?: true }

/** Tar låset om ingen annan körning pågår (eller om ett gammalt lås har gått ut). */
async function acquireLock(ttlMs: number): Promise<boolean> {
  const row = await queryOne<{ key: string }>(
    `INSERT INTO api_rate_limits (key, window_start, count) VALUES ($1, clock_timestamp(), 1)
     ON CONFLICT (key) DO UPDATE SET window_start = clock_timestamp(), count = 1
       WHERE api_rate_limits.window_start < clock_timestamp() - $2::interval
     RETURNING key`,
    [LOCK_KEY, `${Math.ceil(ttlMs / 1000)} seconds`],
  )
  return row !== null
}

const releaseLock = () => query('DELETE FROM api_rate_limits WHERE key = $1', [LOCK_KEY]).catch(() => undefined)

/** Arbetsställen i sparade SCB-leads som saknar kontroll eller har en kontroll äldre än RECHECK_AFTER */
async function due(limit: number): Promise<number[]> {
  const rows = await query<{ cfar_nr: string }>(
    `SELECT w.cfar_nr FROM (
       SELECT DISTINCT substring(place_id from 5)::bigint AS cfar_nr FROM lead_contacts WHERE place_id ~ '^scb:[1-9][0-9]{0,14}$'
     ) w LEFT JOIN scb_workplace_checks c ON c.cfar_nr = w.cfar_nr
     WHERE c.checked_at IS NULL OR c.checked_at < now() - $1::interval
     ORDER BY c.checked_at NULLS FIRST, w.cfar_nr LIMIT $2`,
    [RECHECK_AFTER, limit],
  )
  return rows.map(r => Number(r.cfar_nr))
}

/** Arbetsställen i sparade SCB-leads utan kontroll eller med en kontroll äldre än BACKLOG_AFTER (eftersläpning) */
export async function staleWorkplaces(): Promise<number> {
  const row = await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM (
       SELECT DISTINCT substring(place_id from 5)::bigint AS cfar_nr FROM lead_contacts WHERE place_id ~ '^scb:[1-9][0-9]{0,14}$'
     ) w LEFT JOIN scb_workplace_checks c ON c.cfar_nr = w.cfar_nr
     WHERE c.checked_at IS NULL OR c.checked_at < now() - $1::interval`,
    [BACKLOG_AFTER],
  )
  return Number(row?.n ?? 0)
}

export async function recheckScbWorkplaces({ budgetMs = 240_000, limit = 1000 }: { budgetMs?: number; limit?: number } = {}): Promise<RecheckResult> {
  if (!(await acquireLock(budgetMs + 60_000))) return { checked: 0, failed: 0, staleOver10Days: await staleWorkplaces(), stoppedEarly: false, busy: true }
  const deadline = Date.now() + budgetMs
  let checked = 0
  let failed = 0
  let stoppedEarly = false
  try {
    for (const cfarNr of await due(limit)) {
      if (Date.now() > deadline - LOOKUP_RESERVE_MS) { stoppedEarly = true; break }
      try {
        await recordWorkplaceCheck(cfarNr, await getWorkplaceBlocks(cfarNr))
        checked++
      } catch (err) {
        failed++
        // SCB ber oss vänta: avbryt hela körningen (kön har redan pausats av adaptern)
        if (err instanceof ScbError && err.status === 429) { stoppedEarly = true; break }
      }
    }
  } finally {
    await releaseLock()
  }
  return { checked, failed, staleOver10Days: await staleWorkplaces(), stoppedEarly }
}
