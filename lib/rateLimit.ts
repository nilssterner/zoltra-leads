import { NextRequest, NextResponse } from 'next/server'
import { query, queryOne } from '@/lib/db'

// Rate limiting i databasen, gemensam för alla serverinstanser.
// Varje nyckel har ett fönster som startar vid första anropet; räkningen är atomär (en SQL-sats).
// Databasfel kastas vidare – anroparen nekar då anropet (fail closed).

/**
 * Klientens IP-adress. Proxyheaders (x-real-ip, x-forwarded-for) kan förfalskas av klienten och används
 * bara bakom en betrodd proxy: på Vercel (som skriver över dem) eller med ZOLTRA_TRUST_PROXY=1.
 * Utan betrodd proxy delar alla förfrågningar utan req.ip samma nyckel (spärren per konto gäller ändå).
 */
export function clientIp(req: NextRequest): string {
  if (req.ip) return req.ip
  if (process.env.VERCEL || process.env.ZOLTRA_TRUST_PROXY === '1') {
    return req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'okänd'
  }
  return 'okänd'
}

export async function rateLimit(keys: string[], limit: number, windowMs: number): Promise<{ ok: boolean; retryAfterSec: number }> {
  for (const key of keys) {
    const row = await queryOne<{ count: number; retry_after: number }>(
      `INSERT INTO api_rate_limits (key, window_start, count) VALUES ($1, NOW(), 1)
       ON CONFLICT (key) DO UPDATE SET
         count        = CASE WHEN api_rate_limits.window_start <= NOW() - $2::interval THEN 1 ELSE api_rate_limits.count + 1 END,
         window_start = CASE WHEN api_rate_limits.window_start <= NOW() - $2::interval THEN NOW() ELSE api_rate_limits.window_start END
       RETURNING count, CEIL(EXTRACT(EPOCH FROM (window_start + $2::interval - NOW())))::int AS retry_after`,
      [key, `${windowMs} milliseconds`]
    )
    if (row && row.count > limit) return { ok: false, retryAfterSec: Math.max(1, row.retry_after) }
  }
  // Städa gamla rader ibland (IP-adresser och användar-id ska inte sparas längre än nödvändigt)
  if (Math.random() < 0.01) await pruneSecurityTables().catch(() => null)
  return { ok: true, retryAfterSec: 0 }
}

/** Tar bort utgångna fönster, gamla kostnadsräknare och utgångna lås. */
export async function pruneSecurityTables(): Promise<void> {
  await query(`DELETE FROM api_rate_limits WHERE window_start < NOW() - INTERVAL '1 day'`)
  await query(`DELETE FROM daily_caps WHERE day < CURRENT_DATE - 7`)
  await query(`DELETE FROM inflight_requests WHERE expires_at < NOW()`)
  // Better Auths spärr för inloggning och registrering ("lastRequest" i millisekunder); längsta fönster är 1 timme
  await query(`DELETE FROM rate_limits WHERE "lastRequest" < (EXTRACT(EPOCH FROM NOW()) * 1000)::bigint - 86400000`)
}

/** Kontrollerar alla nycklar. Returnerar ett felsvar (429, eller 503 om databasen inte svarar) eller null. */
export async function enforceRateLimit(keys: string[], limit: number, windowMs: number, extra: Record<string, unknown> = {}): Promise<NextResponse | null> {
  try {
    const result = await rateLimit(keys, limit, windowMs)
    return result.ok ? null : rateLimitResponse(result.retryAfterSec, extra)
  } catch (err) {
    console.error('[zoltra] Rate limiting misslyckades:', err)
    return NextResponse.json(
      { ...extra, error: 'Tjänsten är tillfälligt otillgänglig. Försök igen om en stund.' },
      { status: 503 }
    )
  }
}

export function rateLimitResponse(retryAfterSec: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json(
    { ...extra, error: 'För många förfrågningar på kort tid. Vänta en stund och försök igen.' },
    { status: 429, headers: { 'Retry-After': String(retryAfterSec) } }
  )
}
