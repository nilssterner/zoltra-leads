import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { verifyCurrentPassword, deleteUserAccount } from '@/lib/account'
import { clientIp, enforceRateLimit } from '@/lib/rateLimit'
import { serviceUnavailable } from '@/lib/usage'
import { queryOne } from '@/lib/db'
import { logServerError } from '@/lib/log'

// Radering av konto. Kräver inloggning, lösenord och att användaren skriver RADERA.
const LIMIT = 10
const WINDOW_MS = 15 * 60 * 1000
const CONFIRMATION = 'RADERA'

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in för att radera ditt konto.' }, { status: 401 })

  const limited = await enforceRateLimit([`account:${userId}`, `account-ip:${clientIp(req)}`], LIMIT, WINDOW_MS)
  if (limited) return limited

  const body = await req.json().catch(() => ({})) as { password?: unknown; confirmation?: unknown }
  if (body.confirmation !== CONFIRMATION) {
    return NextResponse.json({ error: `Skriv ${CONFIRMATION} för att bekräfta.` }, { status: 400 })
  }
  if (!await verifyCurrentPassword(req, body.password)) {
    return NextResponse.json({ error: 'Fel lösenord.' }, { status: 403 })
  }

  // Ett pågående betalt abonnemang måste sägas upp först, annars fortsätter Stripe att debitera
  const active = await queryOne(
    `SELECT 1 FROM subscriptions WHERE user_id = $1 AND stripe_subscription_id IS NOT NULL
       AND status IN ('active', 'trialing', 'past_due', 'unpaid') AND cancel_at_period_end = false`,
    [userId]
  ).catch(() => null)
  if (active) {
    return NextResponse.json({ error: 'Säg upp ditt abonnemang under Hantera abonnemang innan du raderar kontot.' }, { status: 409 })
  }

  try {
    await deleteUserAccount(userId)
  } catch (err) {
    logServerError('/api/account/delete', err)
    return serviceUnavailable()
  }

  // Sessionen raderades med kontot; ta även bort cookien i webbläsaren
  const res = NextResponse.json({ ok: true })
  for (const name of ['zoltra.session_token', '__Secure-zoltra.session_token']) {
    res.cookies.set(name, '', { path: '/', maxAge: 0 })
  }
  return res
}
