import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { getUserPlan, serviceUnavailable } from '@/lib/usage'
import { logServerError } from '@/lib/log'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })

  const userPlan = await getUserPlan(userId).catch(() => null)
  if (!userPlan) return serviceUnavailable()
  const { plan } = userPlan

  if (!plan.canViewStats) {
    return NextResponse.json(
      { error: `Statistik ingår inte i ${plan.name}-planen.` },
      { status: 402 }
    )
  }

  // Statistiken bygger på verkligt lagrade händelser: sparade leads, de statusar användaren
  // själv sätter i pipelinen, samt genomförda sökningar och mejlgenereringar.
  try {
    const leads = await queryOne<Record<string, number>>(
      `SELECT
         COUNT(*)::int                                                    AS saved,
         COUNT(*) FILTER (WHERE status <> 'ny')::int                      AS contacted,
         COUNT(*) FILTER (WHERE status IN ('svarat', 'möte_bokat'))::int  AS replied,
         COUNT(*) FILTER (WHERE status = 'möte_bokat')::int               AS meetings
       FROM lead_contacts WHERE user_id = $1`,
      [userId]
    )
    const used = await queryOne<Record<string, number>>(
      `SELECT COALESCE(SUM(leads_used), 0)::int AS searches, COALESCE(SUM(generations_used), 0)::int AS generations
       FROM usage_counters WHERE user_id = $1`,
      [userId]
    )
    const contacted = leads?.contacted ?? 0
    const replied = leads?.replied ?? 0
    return NextResponse.json({
      savedLeads: leads?.saved ?? 0,
      contacted,
      replied,
      meetings: leads?.meetings ?? 0,
      replyRate: contacted > 0 ? Math.round((replied / contacted) * 100) : 0,
      leadSearches: used?.searches ?? 0,
      generations: used?.generations ?? 0,
    })
  } catch (err) {
    logServerError('/api/stats', err)
    return serviceUnavailable()
  }
}
