import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { serviceUnavailable } from '@/lib/usage'
import { logServerError } from '@/lib/log'

type Ctx = { params: Promise<{ id: string }> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Sparar valt och ev. redigerat förslag på en egen generering. Kostar inga krediter. */
export async function PUT(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Hittades inte' }, { status: 404 })

  const body = await req.json().catch(() => ({})) as { index?: unknown; subject?: unknown; body?: unknown }
  const valid = Number.isInteger(body.index) && (body.index as number) >= 0 && (body.index as number) <= 2
    && typeof body.subject === 'string' && body.subject.length <= 300
    && typeof body.body === 'string' && body.body.length <= 10000
  if (!valid) return NextResponse.json({ error: 'Ogiltigt förslag' }, { status: 400 })

  try {
    const row = await queryOne(
      `UPDATE email_generations
       SET selected_index = $3, selected_subject = $4, selected_body = $5, updated_at = NOW()
       WHERE id = $1 AND user_id = $2 RETURNING id`,
      [id, userId, body.index, body.subject, body.body]
    )
    if (!row) return NextResponse.json({ error: 'Hittades inte' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    logServerError('/api/history/[id]', err)
    return serviceUnavailable()
  }
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Hittades inte' }, { status: 404 })
  try {
    const row = await queryOne('DELETE FROM email_generations WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId])
    if (!row) return NextResponse.json({ error: 'Hittades inte' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    logServerError('/api/history/[id]', err)
    return serviceUnavailable()
  }
}
