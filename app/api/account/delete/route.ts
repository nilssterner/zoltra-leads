import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { verifyCurrentPassword, deleteUserAccount, subscriptionBlocksDeletion } from '@/lib/account'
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

  // Kontot raderas inte så länge ett Stripe-abonnemang kan ge fler betalningar eller händelser (alla statusar utom
  // avslutade: canceled och incomplete_expired). Annars kan Stripe debitera, eller skicka händelser som inte längre
  // kan kopplas till något konto. Kontrollen är stängd vid fel: kan databasen inte läsas raderas inget.
  let sub: { status: string | null; cancel_at_period_end: boolean; cancel_at: Date | null; current_period_end: Date | null } | null
  try {
    sub = await queryOne(
      `SELECT status, cancel_at_period_end, cancel_at, current_period_end FROM subscriptions
       WHERE user_id = $1 AND stripe_subscription_id IS NOT NULL AND COALESCE(status, '') NOT IN ('canceled', 'incomplete_expired')`,
      [userId]
    )
  } catch (err) {
    logServerError('/api/account/delete', err)
    return serviceUnavailable()
  }
  const blocked = subscriptionBlocksDeletion(sub)
  if (blocked) return NextResponse.json({ error: blocked, code: 'subscription_active' }, { status: 409 })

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
