import { NextRequest, NextResponse } from 'next/server'
import { DEFAULT_QUOTA } from '@/lib/quota'
import { getUserId } from '@/lib/db/session'
import { getUserQuota, serviceUnavailable } from '@/lib/usage'

/** Den inloggade användarens plan och förbrukning, direkt från databasen. */
export async function GET(req: NextRequest) {
  const userId = await getUserId(req)

  let res: NextResponse
  if (!userId) {
    res = NextResponse.json({ quota: DEFAULT_QUOTA })
  } else {
    try {
      res = NextResponse.json({ quota: await getUserQuota(userId) })
    } catch {
      res = serviceUnavailable()
    }
  }

  // Ta bort den gamla kvotcookien – den används inte längre
  res.cookies.set('zoltra_quota', '', { path: '/', maxAge: 0 })
  return res
}
