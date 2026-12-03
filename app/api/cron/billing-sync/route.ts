import { NextRequest, NextResponse } from 'next/server'
import { getStripe, logStripeError } from '@/lib/billing/config'
import { syncStripeEvents } from '@/lib/billing/sync'
import { pruneLeadSearches } from '@/lib/leadSearches'
import { processReviewNotifications } from '@/lib/billing/reviewNotify'

// Daglig avstämning (Vercel Cron, vercel.json): hämtar Stripe-händelser som webhooken missade – t.ex. en förnyelse
// för en användare som inte loggar in – och tillämpar dem med webhookens logik. Idempotent (stripe_events).
// Fönstret täcker flera dygn, så att en missad körning tas igen nästa dag.
export const dynamic = 'force-dynamic'
export const maxDuration = 120
const WINDOW_S = 7 * 24 * 60 * 60

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  // Utan hemlighet nekas alla anrop (fail closed)
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Ej auktoriserat' }, { status: 401 })
  }
  // Sökhistorik äldre än 30 dagar raderas även för konton som inte söker igen
  await pruneLeadSearches().catch(err => console.error('[zoltra] Gallring av sökhistorik misslyckades:', (err as Error)?.message))
  // Granskningsärenden: aviseringar som inte gick fram och påminnelser efter 2 arbetsdagar (ingen återbetalning)
  const notified = await processReviewNotifications().catch(err => {
    console.error('[zoltra] Aviseringar för granskningsärenden misslyckades', (err as Error)?.constructor?.name)
    return null
  })
  const stripe = getStripe()
  if (!stripe) return NextResponse.json({ synced: false, notified })
  try {
    const result = await syncStripeEvents(stripe, Math.floor(Date.now() / 1000) - WINDOW_S)
    if (result.retry_later) console.error('[zoltra] Stripe-avstämning: händelser kunde inte kopplas till konto', { antal: result.retry_later })
    return NextResponse.json({ synced: true, ...result, notified })
  } catch (err) {
    logStripeError('Daglig Stripe-avstämning misslyckades', err)
    return NextResponse.json({ synced: false }, { status: 503 })
  }
}
