import { NextRequest, NextResponse } from 'next/server'
import { waitUntil } from '@vercel/functions'
import { getStripe, eventModeAllowed } from '@/lib/billing/config'
import { processStripeEvent, RetryLaterError } from '@/lib/billing/webhook'
import { processReviewNotifications } from '@/lib/billing/reviewNotify'
import { opsLog, errorCategory } from '@/lib/log'
import { alertAdmin, alertCategory } from '@/lib/opsAlert'

// Stripe-webhook. Endast signaturverifierade händelser tillämpas (STRIPE_WEBHOOK_SECRET).
// Varje anrop loggas som en JSON-rad ("zoltra":"stripe_webhook") med utfall, händelsetyp, händelsens id hos Stripe,
// läge och tid – aldrig innehållet i händelsen, personuppgifter eller hemligheter.
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  const stripe = getStripe()
  const started = Date.now()
  if (!secret || !stripe) {
    opsLog('error', 'stripe_webhook', { outcome: 'not_configured', status: 503 })
    waitUntil(alertAdmin('stripe-webhook', 'not_configured', 'Stripe-webhooken tog emot en händelse men Stripe är inte konfigurerat (nyckel eller webhookhemlighet saknas).').then(() => undefined))
    return NextResponse.json({ error: 'Betalningar är inte konfigurerade.' }, { status: 503 })
  }

  const signature = req.headers.get('stripe-signature')
  if (!signature) {
    opsLog('warn', 'stripe_webhook', { outcome: 'missing_signature', status: 400 })
    return NextResponse.json({ error: 'Signatur saknas.' }, { status: 400 })
  }
  const payload = await req.text()

  let event
  try {
    event = await stripe.webhooks.constructEventAsync(payload, signature, secret)
  } catch {
    opsLog('warn', 'stripe_webhook', { outcome: 'invalid_signature', status: 400 })
    return NextResponse.json({ error: 'Ogiltig signatur.' }, { status: 400 })
  }
  const base = { eventId: event.id, eventType: event.type, livemode: event.livemode }

  // Skydd mot oavsiktliga produktionsbetalningar: livehändelser tillämpas bara i produktion med ZOLTRA_STRIPE_LIVE=1
  // och testhändelser tillämpas aldrig i Vercel Production
  if (!eventModeAllowed(event.livemode)) {
    opsLog('error', 'stripe_webhook', { ...base, outcome: 'mode_rejected', status: 400 })
    return NextResponse.json({ error: event.livemode ? 'Livehändelser tas inte emot här.' : 'Testhändelser tas inte emot här.' }, { status: 400 })
  }

  try {
    const result = await processStripeEvent(event)
    // Aviseringar för nya granskningsärenden efter COMMIT och efter svaret till Stripe (waitUntil). Fel här påverkar
    // inte händelsen; reservation och återförsök gör att nästa webhook eller den dagliga körningen tar igen.
    waitUntil(processReviewNotifications().then(() => undefined, err => opsLog('error', 'review_notifications', { source: 'webhook', ...errorCategory(err) })))
    opsLog('info', 'stripe_webhook', { ...base, outcome: result, status: 200, ms: Date.now() - started })
    return NextResponse.json({ received: true, result })
  } catch (err) {
    // 500 gör att Stripe skickar händelsen igen senare. Retry-later (t.ex. ännu inte kopplad till konto) är förväntat
    // och loggas som varning; övriga fel som fel med kategori.
    if (err instanceof RetryLaterError) {
      opsLog('warn', 'stripe_webhook', { ...base, outcome: 'retry_later', reason: err.constructor.name, status: 500, ms: Date.now() - started })
    } else {
      opsLog('error', 'stripe_webhook', { ...base, outcome: 'error', ...errorCategory(err), status: 500, ms: Date.now() - started })
      waitUntil(alertAdmin('stripe-webhook', alertCategory(err), `En Stripe-händelse (${event.type}) kunde inte behandlas. Stripe försöker igen.`).then(() => undefined))
    }
    return NextResponse.json({ error: 'Försök igen.' }, { status: 500 })
  }
}
