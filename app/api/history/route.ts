import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { query } from '@/lib/db'
import { listGenerations } from '@/lib/history'
import { serviceUnavailable } from '@/lib/usage'

/** Den inloggades senaste mejlgenereringar. */
export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  try {
    return NextResponse.json({ entries: await listGenerations(userId) })
  } catch {
    return serviceUnavailable()
  }
}

/** Rensar den inloggades historik. */
export async function DELETE(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  try {
    await query('DELETE FROM email_generations WHERE user_id = $1', [userId])
    return NextResponse.json({ ok: true })
  } catch {
    return serviceUnavailable()
  }
}
