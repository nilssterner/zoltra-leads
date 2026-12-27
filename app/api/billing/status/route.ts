import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { getUserPlan } from '@/lib/usage'
import { paidPlanAvailable, stripeUserAllowed } from '@/lib/billing/config'
import { customerReviewStatus } from '@/lib/billing/reviews'
import { logServerError } from '@/lib/log'
import { waitUntil } from '@vercel/functions'
import { catchUpOverdueScbPurge } from '@/lib/leads/scbRetention'

// Köpbara planer och användarens abonnemangsstatus – alltid från databasen (verifierade webhooks).
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  // Skydd mot uteblivna cron-körningar: tar igen en försenad rensning av SCB-uppgifter efter svaret (högst var
  // tionde minut per instans; lib/leads/scbRetention.ts). Påverkar aldrig svaret.
  waitUntil(catchUpOverdueScbPurge().then(() => undefined, () => undefined))
  const userId = await getUserId(req)
  // Pilotfas i liveläge: planerna visas som köpbara bara för tillåtna användare
  const allowed = stripeUserAllowed(userId)
  const available = { pro: allowed && paidPlanAvailable('pro'), pro_max: allowed && paidPlanAvailable('pro_max') }
  // Introduktionserbjudandet har upphört: alltid avstängt (fältet behålls för äldre klienter)
  const introOffer = { active: false, eligible: false }
  if (!userId) return NextResponse.json({ available, introOffer, subscription: null })

  try {
    const [{ plan }, row, review] = await Promise.all([
      getUserPlan(userId),
      queryOne<{ plan_id: string; status: string; current_period_end: Date | null; cancel_at_period_end: boolean; cancel_at: Date | null; last_payment_failed_at: Date | null; stripe_customer_id: string | null; email: string }>(
        `SELECT s.plan_id, s.status, s.current_period_end, s.cancel_at_period_end, s.cancel_at, s.last_payment_failed_at, s.stripe_customer_id, u.email
         FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id WHERE u.id = $1`,
        [userId]
      ),
      customerReviewStatus(userId),
    ])
    return NextResponse.json({
      available,
      introOffer,
      subscription: {
        activePlanId: plan.id,
        stripePlanId: row?.stripe_customer_id ? row.plan_id : null,
        status: row?.stripe_customer_id ? row.status : null,
        currentPeriodEnd: row?.current_period_end ?? null,
        cancelAtPeriodEnd: row?.cancel_at_period_end ?? false,
        // Datum då ett uppsagt abonnemang upphör (cancel_at, annars periodens slut)
        cancelAt: row?.cancel_at_period_end ? (row.cancel_at ?? row.current_period_end) : null,
        paymentFailed: Boolean(row?.last_payment_failed_at),
        // Granskning av köpet: 'pending' (granskas) eller 'rejected' (avvisat); betalplanen gäller inte under tiden
        review,
        canManage: Boolean(row?.stripe_customer_id) && Boolean(available.pro || available.pro_max),
      },
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    // Tillfälligt fel (t.ex. databasen): 503 med unavailable, så att klienten inte tolkar det som utloggad
    logServerError('/api/billing/status', err)
    return NextResponse.json({ available, introOffer, subscription: null, unavailable: true }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
