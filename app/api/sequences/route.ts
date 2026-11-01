import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { query, queryOne } from '@/lib/db'
import { Sequence, SequenceStep } from '@/lib/db/types'
import { followUpPlanCheck } from '@/lib/usage'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ sequences: [] })

  const sequences = await query<Sequence>(
    'SELECT * FROM sequences WHERE user_id=$1 ORDER BY created_at DESC',
    [userId]
  ).catch(() => [] as Sequence[])

  return NextResponse.json({ sequences })
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })

  const denied = await followUpPlanCheck(userId)
  if (denied) return denied

  const body = await req.json() as { name: string; steps: SequenceStep[] }
  if (!body.name || !Array.isArray(body.steps) || body.steps.length === 0) {
    return NextResponse.json({ error: 'Namn och minst ett steg krävs' }, { status: 400 })
  }
  if (body.steps.length > 4) {
    return NextResponse.json({ error: 'Max 4 steg per sekvens (original + 3 uppföljningar)' }, { status: 400 })
  }

  const seq = await queryOne<Sequence>(
    `INSERT INTO sequences (user_id, name, steps) VALUES ($1,$2,$3) RETURNING *`,
    [userId, body.name, JSON.stringify(body.steps)]
  )
  return NextResponse.json({ sequence: seq }, { status: 201 })
}
