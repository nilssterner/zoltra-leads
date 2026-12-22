import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { verifyCurrentPassword, exportUserData } from '@/lib/account'
import { clientIp, enforceRateLimit } from '@/lib/rateLimit'
import { serviceUnavailable } from '@/lib/usage'
import { logServerError } from '@/lib/log'

// Export av egna uppgifter (dataportabilitet). Kräver inloggning och lösenord.
const LIMIT = 10
const WINDOW_MS = 15 * 60 * 1000

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in för att exportera dina uppgifter.' }, { status: 401 })

  const limited = await enforceRateLimit([`account:${userId}`, `account-ip:${clientIp(req)}`], LIMIT, WINDOW_MS)
  if (limited) return limited

  const body = await req.json().catch(() => ({})) as { password?: unknown }
  if (!await verifyCurrentPassword(req, body.password)) {
    return NextResponse.json({ error: 'Fel lösenord.' }, { status: 403 })
  }

  try {
    const data = await exportUserData(userId)
    return new NextResponse(JSON.stringify(data, null, 2), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="zoltra-export-${new Date().toISOString().slice(0, 10)}.json"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    logServerError('/api/account/export', err)
    return serviceUnavailable()
  }
}
