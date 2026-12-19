import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { getUserPlan } from '@/lib/usage'
import { paidPlanAvailable, introOfferConfigured, stripeUserAllowed, getStripe, introPlanChangeLocked } from '@/lib/billing/config'
import { introOfferEligible, introOfferEndForUser } from '@/lib/billing/introOffer'
import { customerReviewStatus } from '@/lib/billing/reviews'

// Köpbara planer och användarens abonnemangsstatus – alltid från databasen (verifierade webhooks).
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  // Pilotfas i liveläge: planerna visas som köpbara bara för tillåtna användare
  const allowed = stripeUserAllowed(userId)
  const available = { pro: allowed && paidPlanAvailable('pro'), pro_max: allowed && paidPlanAvailable('pro_max') }
  const introActive = allowed && introOfferConfigured()
  if (!userId) return NextResponse.json({ available, introOffer: { active: introActive, eligible: introActive }, subscription: null })

  try {
    const [{ plan }, row, introEndsAt, review] = await Promise.all([
      getUserPlan(userId),
      queryOne<{ plan_id: string; status: string; current_period_end: Date | null; cancel_at_period_end: boolean; cancel_at: Date | null; last_payment_failed_at: Date | null; stripe_subscription_id: string | null; stripe_customer_id: string | null; email: string }>(
        `SELECT s.plan_id, s.status, s.current_period_end, s.cancel_at_period_end, s.cancel_at, s.last_payment_failed_at, s.stripe_subscription_id, s.stripe_customer_id, u.email
         FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id WHERE u.id = $1`,
        [userId]
      ),
      introOfferEndForUser(userId),
      customerReviewStatus(userId),
    ])
    const eligible = introActive && row != null && await introOfferEligible(userId, row.email)
    // Planbyte under introduktionsrabatten: avgörs mot Stripe (inte mot databasens datum), som i /api/billing/portal
    const stripe = getStripe()
    const ongoing = row?.stripe_subscription_id && row.stripe_customer_id && !['canceled', 'incomplete_expired'].includes(row.status)
    const planChangeLocked = Boolean(ongoing && stripe && await introPlanChangeLocked(stripe, row!.stripe_subscription_id!))
    return NextResponse.json({
      available,
      introOffer: { active: introActive, eligible },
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
        // Visas bara medan rabatten pågår
        introEndsAt: introEndsAt && introEndsAt.getTime() > Date.now() ? introEndsAt.toISOString() : null,
        planChangeLocked,
      },
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ available, subscription: null })
  }
}
