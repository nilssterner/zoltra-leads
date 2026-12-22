import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { listLeadSearches } from '@/lib/leadSearches'
import { serviceUnavailable } from '@/lib/usage'
import { logServerError } from '@/lib/log'

// Sökhistorik: egna genomförda leadsökningar de senaste 30 dagarna. Kostar inga krediter.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in.' }, { status: 401 })
  try {
    return NextResponse.json({ searches: await listLeadSearches(userId) })
  } catch (err) {
    logServerError('/api/searches', err)
    return serviceUnavailable()
  }
}
