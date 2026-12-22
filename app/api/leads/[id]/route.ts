import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { serviceUnavailable } from '@/lib/usage'
import { LeadContact } from '@/lib/db/types'
import { maskSavedLeads } from '@/lib/leads/suppression'
import { logServerError } from '@/lib/log'

type Ctx = { params: Promise<{ id: string }> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Giltigt kalenderdatum ÅÅÅÅ-MM-DD (t.ex. inte 2026-02-30). */
function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** Sparar anteckningar och nästa uppföljning för ett eget sparat lead. Tomt datum tar bort datumet. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Lead hittades inte' }, { status: 404 })

  const body = await req.json().catch(() => null) as { notes?: unknown; nextFollowUp?: unknown } | null
  const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 2000) : null
  const followUp = body?.nextFollowUp === null || body?.nextFollowUp === '' ? null : body?.nextFollowUp
  if (notes === null || (followUp !== null && (typeof followUp !== 'string' || !isDate(followUp)))) {
    return NextResponse.json({ error: 'Ogiltiga uppgifter' }, { status: 400 })
  }

  let lead: LeadContact | null
  try {
    lead = await queryOne<LeadContact>(
      'UPDATE lead_contacts SET notes = $3, next_follow_up = $4, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *',
      [id, userId, notes, followUp]
    )
  } catch (err) {
    logServerError('/api/leads/[id]', err)
    return serviceUnavailable()
  }
  if (!lead) return NextResponse.json({ error: 'Lead hittades inte' }, { status: 404 })
  // Spärrade kontaktuppgifter döljs även i svaret
  const { leads: [masked] } = await maskSavedLeads([lead])
  return NextResponse.json({ lead: masked })
}

/** Tar bort ett eget sparat lead. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Lead hittades inte' }, { status: 404 })
  try {
    const row = await queryOne('DELETE FROM lead_contacts WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId])
    if (!row) return NextResponse.json({ error: 'Lead hittades inte' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    logServerError('/api/leads/[id]', err)
    return serviceUnavailable()
  }
}
