import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { enforceRateLimit } from '@/lib/rateLimit'
import { getStripe, logStripeError } from '@/lib/billing/config'
import { syncStripeEvents, syncWindowStart } from '@/lib/billing/sync'
import { opsLog, errorCategory } from '@/lib/log'

// Hämtar senaste Stripe-händelser och tillämpar dem med webhookens logik (idempotent). Anropas när användaren
// kommer tillbaka från Stripe eller öppnar abonnemangssidan, så att planen stämmer även om en webhook inte
// har levererats (t.ex. lokalt utan `stripe listen`). Klienten kan aldrig välja plan eller krediter här.
// Anropas också när en inloggad användare öppnar startsidan. Se även den dagliga avstämningen i /api/cron/billing-sync.
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in.' }, { status: 401 })
  // Ett besök på abonnemangssidan och en retur från Stripe gör tillsammans upp till ~6 anrop inom en minut
  const limited = await enforceRateLimit([`billing-sync:${userId}`], 12, 60 * 1000)
  if (limited) return limited

  const stripe = getStripe()
  if (!stripe) return NextResponse.json({ synced: false })
  const row = await queryOne<{ stripe_customer_id: string | null; status: string | null; paid_through: Date | null; current_period_end: Date | null }>(
    'SELECT stripe_customer_id, status, paid_through, current_period_end FROM subscriptions WHERE user_id = $1', [userId]
  ).catch(() => null)
  if (!row?.stripe_customer_id) return NextResponse.json({ synced: false })

  try {
    const since = syncWindowStart(Math.floor(Date.now() / 1000), { status: row.status, paidThrough: row.paid_through, periodEnd: row.current_period_end })
    const result = await syncStripeEvents(stripe, since)
    // Bara när något hände (anropas ofta): tillämpade eller ännu inte kopplade händelser
    if (result.processed || result.retry_later) opsLog(result.retry_later ? 'warn' : 'info', 'billing_sync', { trigger: 'user', ...result })
    return NextResponse.json({ synced: true, processed: result.processed })
  } catch (err) {
    logStripeError('Abonnemanget kunde inte synkroniseras', err)
    opsLog('error', 'billing_sync', { trigger: 'user', outcome: 'error', ...errorCategory(err) })
    return NextResponse.json({ synced: false }, { status: 503 })
  }
}
