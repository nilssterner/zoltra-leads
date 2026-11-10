import { NextRequest, NextResponse } from 'next/server'
import { DEFAULT_QUOTA } from '@/lib/quota'
import { getUserId } from '@/lib/db/session'
import { getUserQuota, serviceUnavailable } from '@/lib/usage'
import { anthropicKeyConfigured } from '@/lib/anthropicKey'

/** Den inloggade användarens plan och förbrukning, direkt från databasen. */
export async function GET(req: NextRequest) {
  const userId = await getUserId(req)

  let res: NextResponse
  if (!userId) {
    res = NextResponse.json({ quota: DEFAULT_QUOTA })
  } else {
    try {
      // TILLFÄLLIG felsökning (endast inloggade): om AI-nyckeln finns i driftsättningen, bara true/false
      res = NextResponse.json({ quota: await getUserQuota(userId), aiConfigured: anthropicKeyConfigured() })
    } catch {
      res = serviceUnavailable()
    }
  }

  // Ta bort den gamla kvotcookien – den används inte längre
  res.cookies.set('zoltra_quota', '', { path: '/', maxAge: 0 })
  return res
}
