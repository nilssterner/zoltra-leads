import { NextResponse } from 'next/server'
import { pool, queryOne } from '@/lib/db'
import { isLiveTestMode } from '@/lib/mockMode'

// Kostnadstak för externa API-anrop, per dag (svensk tid), globalt och per användare.
// Reserveras atomärt i en transaktion INNAN anropen görs: antingen ryms alla poster eller ingen.
// Taken kan justeras med miljövariabler; standardvärdena är försiktiga och bör kalibreras mot budget.

const envInt = (name: string, fallback: number) => {
  const value = Number.parseInt(process.env[name] ?? '', 10)
  return Number.isFinite(value) && value > 0 ? value : fallback
}

// Lokalt testläge med riktiga anrop: fasta, låga tak per dag som inte kan höjas med miljövariabler
const LIVE_TEST_CAPS = { placesCallsPerDay: 5, aiCallsPerDay: 3, userLeadSearchesPerDay: 2, userAiCallsPerDay: 3 }

// Testlägets AI-tak kan höjas med ZOLTRA_LIVE_TEST_AI_CALLS_PER_DAY, men aldrig över 50 per dag
const LIVE_TEST_MAX_AI_CALLS = 50

export function costCaps() {
  if (isLiveTestMode()) {
    const ai = Math.min(envInt('ZOLTRA_LIVE_TEST_AI_CALLS_PER_DAY', LIVE_TEST_CAPS.aiCallsPerDay), LIVE_TEST_MAX_AI_CALLS)
    return { ...LIVE_TEST_CAPS, aiCallsPerDay: ai, userAiCallsPerDay: ai }
  }
  return {
    placesCallsPerDay: envInt('ZOLTRA_CAP_PLACES_CALLS_PER_DAY', 3000),
    aiCallsPerDay: envInt('ZOLTRA_CAP_AI_CALLS_PER_DAY', 5000),
    userLeadSearchesPerDay: envInt('ZOLTRA_CAP_USER_LEAD_SEARCHES_PER_DAY', 30),
    userAiCallsPerDay: envInt('ZOLTRA_CAP_USER_AI_CALLS_PER_DAY', 200),
  }
}

export interface CapEntry {
  key: string
  units: number
  cap: number
  /** Global gräns (alla användare) eller användarens egen */
  scope: 'global' | 'user'
}

const TODAY = `(NOW() AT TIME ZONE 'Europe/Stockholm')::date`

// Testlägets räknare hålls isär från övriga (t.ex. mockade sökningar samma dag)
const capKey = (key: string) => (isLiveTestMode() ? `livetest:${key}` : key)

/** Reserverar alla poster eller ingen. Returnerar posten som inte ryms, eller null. */
export async function reserveDailyCaps(entries: CapEntry[]): Promise<CapEntry | null> {
  if (!pool) throw new Error('Databas ej konfigurerad')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const entry of entries) {
      const { rowCount } = entry.units > entry.cap
        ? { rowCount: 0 }
        : await client.query(
            `INSERT INTO daily_caps (day, key, units) VALUES (${TODAY}, $1, $2)
             ON CONFLICT (day, key) DO UPDATE SET units = daily_caps.units + $2
             WHERE daily_caps.units + $2 <= $3
             RETURNING units`,
            [capKey(entry.key), entry.units, entry.cap]
          )
      if (!rowCount) {
        await client.query('ROLLBACK')
        return entry
      }
    }
    await client.query('COMMIT')
    return null
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null)
    throw err
  } finally {
    client.release()
  }
}

/** Återför reserverade enheter för anrop som aldrig gjordes. */
export async function releaseDailyCaps(entries: Omit<CapEntry, 'cap' | 'scope'>[]): Promise<void> {
  for (const { key, units } of entries) {
    await queryOne(
      `UPDATE daily_caps SET units = GREATEST(units - $2, 0) WHERE day = ${TODAY} AND key = $1`,
      [capKey(key), units]
    ).catch(err => console.error('[zoltra] Kunde inte återföra kostnadstak:', err))
  }
}

export function capExceededResponse(entry: CapEntry, what: string, extra: Record<string, unknown> = {}) {
  return entry.scope === 'global'
    ? NextResponse.json({ ...extra, error: `Zoltra har nått dagens gräns för ${what}. Försök igen i morgon.` }, { status: 503 })
    : NextResponse.json({ ...extra, error: `Du har nått dagens gräns för ${what}. Försök igen i morgon.` }, { status: 429 })
}

// ─── Högst ett pågående kostsamt anrop per användare och funktion ───────────

/** Tar låset om det är ledigt eller har gått ut (t.ex. efter en krasch). */
export async function acquireInflight(key: string, ttlSeconds: number): Promise<boolean> {
  const row = await queryOne(
    `INSERT INTO inflight_requests (key, expires_at) VALUES ($1, NOW() + $2::interval)
     ON CONFLICT (key) DO UPDATE SET expires_at = EXCLUDED.expires_at
     WHERE inflight_requests.expires_at < NOW()
     RETURNING key`,
    [key, `${ttlSeconds} seconds`]
  )
  return Boolean(row)
}

export async function releaseInflight(key: string): Promise<void> {
  await queryOne('DELETE FROM inflight_requests WHERE key = $1', [key])
    .catch(err => console.error('[zoltra] Kunde inte släppa lås:', err))
}

export function inflightResponse(extra: Record<string, unknown> = {}) {
  return NextResponse.json(
    { ...extra, error: 'Din förra förfrågan pågår fortfarande. Vänta tills den är klar och försök igen.' },
    { status: 409 }
  )
}
