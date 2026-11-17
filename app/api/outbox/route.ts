import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { query } from '@/lib/db'
import { OutboxEntry } from '@/lib/db/types'
import { maskRecords } from '@/lib/leads/suppression'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ entries: [] })

  const entries = await query<OutboxEntry>(
    `SELECT id, lead_email, lead_name, subject, status, sent_at, created_at
     FROM outbox WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`,
    [userId]
  ).catch(() => [] as OutboxEntry[])
  // Spärrade mottagaradresser (invändning mot direktmarknadsföring) visas inte
  const { rows } = await maskRecords(entries, { lead_email: 'email' })

  return NextResponse.json({ entries: rows })
}
