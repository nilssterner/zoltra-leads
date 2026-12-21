import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { getStripe, eventModeAllowed } from '@/lib/billing/config'
import { processStripeEvent, RetryLaterError } from '@/lib/billing/webhook'
import { processReviewNotifications } from '@/lib/billing/reviewNotify'

// Stripe-webhook. Endast signaturverifierade händelser tillämpas (STRIPE_WEBHOOK_SECRET).
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  const stripe = getStripe()
  if (!secret || !stripe) return NextResponse.json({ error: 'Betalningar är inte konfigurerade.' }, { status: 503 })

  const signature = req.headers.get('stripe-signature')
  if (!signature) return NextResponse.json({ error: 'Signatur saknas.' }, { status: 400 })
  const payload = await req.text()

  let event
  try {
    event = await stripe.webhooks.constructEventAsync(payload, signature, secret)
  } catch {
    return NextResponse.json({ error: 'Ogiltig signatur.' }, { status: 400 })
  }

  // Skydd mot oavsiktliga produktionsbetalningar: livehändelser tillämpas bara i produktion med ZOLTRA_STRIPE_LIVE=1
  // och testhändelser tillämpas aldrig i Vercel Production
  if (!eventModeAllowed(event.livemode)) {
    console.error(`[zoltra] Stripe-händelse i ${event.livemode ? 'liveläge' : 'testläge'} avvisad:`, event.type)
    return NextResponse.json({ error: event.livemode ? 'Livehändelser tas inte emot här.' : 'Testhändelser tas inte emot här.' }, { status: 400 })
  }

  try {
    const result = await processStripeEvent(event)
    // Aviseringar för nya granskningsärenden efter COMMIT och efter svaret till Stripe (waitUntil). Fel här påverkar
    // inte händelsen; reservation och återförsök gör att nästa webhook eller den dagliga körningen tar igen.
    waitUntil(processReviewNotifications().then(() => undefined, err => console.error('[zoltra] Aviseringar för granskningsärenden misslyckades', (err as Error)?.constructor?.name)))
    return NextResponse.json({ received: true, result })
  } catch (err) {
    // 500 gör att Stripe skickar händelsen igen senare
    if (!(err instanceof RetryLaterError)) console.error('[zoltra] Stripe-webhook misslyckades:', event.type, err)
    return NextResponse.json({ error: 'Försök igen.' }, { status: 500 })
  }
}
