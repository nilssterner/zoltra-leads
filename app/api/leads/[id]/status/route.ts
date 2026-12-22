import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { LeadContact, LeadStatus, LEAD_STATUSES } from '@/lib/db/types'
import { serviceUnavailable } from '@/lib/usage'
import { maskSavedLeads } from '@/lib/leads/suppression'
import { logServerError } from '@/lib/log'

type Ctx = { params: Promise<{ id: string }> }

const VALID_STATUSES = LEAD_STATUSES.map(s => s.value)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PUT(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Ogiltigt id' }, { status: 400 })

  const body = await req.json().catch(() => null) as { status?: LeadStatus } | null
  if (!body || !VALID_STATUSES.includes(body.status as LeadStatus)) {
    return NextResponse.json({ error: `Ogiltig status. Tillåtna: ${VALID_STATUSES.join(', ')}` }, { status: 400 })
  }

  let lead: LeadContact | null
  try {
    lead = await queryOne<LeadContact>(
      `UPDATE lead_contacts SET status=$3, updated_at=NOW()
       WHERE id=$1 AND user_id=$2 RETURNING *`,
      [id, userId, body.status]
    )
  } catch (err) {
    logServerError('/api/leads/[id]/status', err)
    return serviceUnavailable()
  }
  if (!lead) return NextResponse.json({ error: 'Lead hittades inte' }, { status: 404 })
  // Spärrade kontaktuppgifter döljs även i svaret på statusändringen
  const { leads: [masked] } = await maskSavedLeads([lead])
  return NextResponse.json({ lead: masked })
}
