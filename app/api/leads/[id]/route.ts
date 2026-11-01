import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { serviceUnavailable } from '@/lib/usage'

type Ctx = { params: Promise<{ id: string }> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
  } catch {
    return serviceUnavailable()
  }
}
