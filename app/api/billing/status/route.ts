import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { getUserPlan } from '@/lib/usage'
import { paidPlanAvailable } from '@/lib/billing/config'

// Köpbara planer och användarens abonnemangsstatus – alltid från databasen (verifierade webhooks).
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const available = { pro: paidPlanAvailable('pro'), pro_max: paidPlanAvailable('pro_max') }
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ available, subscription: null })

  try {
    const [{ plan }, row] = await Promise.all([
      getUserPlan(userId),
      queryOne<{ plan_id: string; status: string; current_period_end: Date | null; cancel_at_period_end: boolean; cancel_at: Date | null; last_payment_failed_at: Date | null; stripe_customer_id: string | null }>(
        'SELECT plan_id, status, current_period_end, cancel_at_period_end, cancel_at, last_payment_failed_at, stripe_customer_id FROM subscriptions WHERE user_id = $1',
        [userId]
      ),
    ])
    return NextResponse.json({
      available,
      subscription: {
        activePlanId: plan.id,
        stripePlanId: row?.stripe_customer_id ? row.plan_id : null,
        status: row?.stripe_customer_id ? row.status : null,
        currentPeriodEnd: row?.current_period_end ?? null,
        cancelAtPeriodEnd: row?.cancel_at_period_end ?? false,
        // Datum då ett uppsagt abonnemang upphör (cancel_at, annars periodens slut)
        cancelAt: row?.cancel_at_period_end ? (row.cancel_at ?? row.current_period_end) : null,
        paymentFailed: Boolean(row?.last_payment_failed_at),
        canManage: Boolean(row?.stripe_customer_id) && Boolean(available.pro || available.pro_max),
      },
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ available, subscription: null })
  }
}
