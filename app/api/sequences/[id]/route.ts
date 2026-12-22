import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { query, queryOne } from '@/lib/db'
import { Sequence, SequenceStep } from '@/lib/db/types'
import { serviceUnavailable } from '@/lib/usage'
import { logServerError } from '@/lib/log'

type Ctx = { params: Promise<{ id: string }> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Ogiltigt id' }, { status: 400 })
  const seq = await queryOne<Sequence>('SELECT * FROM sequences WHERE id=$1 AND user_id=$2', [id, userId]).catch(() => undefined)
  if (seq === undefined) return serviceUnavailable()
  if (!seq) return NextResponse.json({ error: 'Sekvens hittades inte' }, { status: 404 })
  return NextResponse.json({ sequence: seq })
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Ogiltigt id' }, { status: 400 })
  const body = await req.json().catch(() => null) as { name?: string; steps?: SequenceStep[] } | null
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Ogiltig begäran' }, { status: 400 })
  const seq = await queryOne<Sequence>(
    `UPDATE sequences SET
       name = COALESCE($3, name),
       steps = COALESCE($4, steps)
     WHERE id=$1 AND user_id=$2 RETURNING *`,
    [id, userId, body.name ?? null, body.steps ? JSON.stringify(body.steps) : null]
  ).catch(() => undefined)
  if (seq === undefined) return serviceUnavailable()
  if (!seq) return NextResponse.json({ error: 'Sekvens hittades inte' }, { status: 404 })
  return NextResponse.json({ sequence: seq })
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Ogiltigt id' }, { status: 400 })
  try {
    await query('DELETE FROM sequences WHERE id=$1 AND user_id=$2', [id, userId])
  } catch (err) {
    logServerError('/api/sequences/[id]', err)
    return serviceUnavailable()
  }
  return NextResponse.json({ ok: true })
}
