import { NextRequest, NextResponse } from 'next/server'
import type Stripe from 'stripe'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { enforceRateLimit } from '@/lib/rateLimit'
import { getStripe, stripeUserAllowed, appBaseUrl, logStripeError, priceIdFor, planForPrice, assertPriceMatches, PriceMismatchError, introDiscountActive, INTRO_PLAN_CHANGE_BLOCKED } from '@/lib/billing/config'

// Stripe Customer Portal för användarens egen kund. action:
//   'change'  – direkt till Stripes bekräftelse av byte mellan Pro och Premium (uppgradering/nedgradering)
//   'cancel'  – direkt till uppsägning
//   'manage'  – portalens startsida (betalningsuppgifter, kvitton m.m.); under introduktionsrabatten bara byte av
//               betalningsmetod, eftersom startsidan annars tillåter planbyte
// Under introduktionsrabatten nekas 'change' med 403 (kontrolleras mot Stripe, inte mot klienten).
// Planen ändras aldrig här – bara av Stripe-händelser (webhook eller synkronisering).
export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in för att hantera ditt abonnemang.' }, { status: 401 })
  const limited = await enforceRateLimit([`portal:${userId}`], 10, 10 * 60 * 1000)
  if (limited) return limited

  const stripe = getStripe()
  if (!stripe) return NextResponse.json({ error: 'Betalningar är inte aktiverade ännu.' }, { status: 503 })
  const row = await queryOne<{ stripe_customer_id: string | null; stripe_subscription_id: string | null }>(
    'SELECT stripe_customer_id, stripe_subscription_id FROM subscriptions WHERE user_id = $1', [userId]
  ).catch(() => null)
  if (!row?.stripe_customer_id) return NextResponse.json({ error: 'Du har inget abonnemang att hantera.' }, { status: 404 })

  const body = await req.json().catch(() => ({})) as { action?: unknown }
  const action = body.action === 'change' || body.action === 'cancel' ? body.action : 'manage'
  // Pilotfas i liveläge: planbyte och portalen i övrigt bara för tillåtna användare. Uppsägning går alltid.
  if (action !== 'cancel' && !stripeUserAllowed(userId)) {
    return NextResponse.json({ error: 'Abonnemanget kan inte hanteras här just nu.' }, { status: 403 })
  }
  const returnUrl = `${appBaseUrl()}/abonnemang?uppdaterad=1`

  try {
    let flow: Stripe.BillingPortal.SessionCreateParams.FlowData | undefined
    if (action !== 'manage' && !row.stripe_subscription_id) return NextResponse.json({ error: 'Du har inget aktivt abonnemang.' }, { status: 404 })
    // Abonnemanget och dess rabatter hämtas från Stripe (inte från klienten) för att avgöra om introduktionsrabatten pågår
    // För 'manage' får ett fel här inte stänga portalen: då visas bara byte av betalningsmetod (inget planbyte).
    let retrieveFailed = false
    const subscription = !row.stripe_subscription_id ? null
      : action === 'manage'
        ? await stripe.subscriptions.retrieve(row.stripe_subscription_id, { expand: ['discounts'] }).catch(err => {
            logStripeError('Abonnemanget kunde inte hämtas för kundportalen', err)
            retrieveFailed = true
            return null
          })
        : await stripe.subscriptions.retrieve(row.stripe_subscription_id, { expand: ['discounts'] })
    if (subscription && subscription.customer !== row.stripe_customer_id && (subscription.customer as { id?: string })?.id !== row.stripe_customer_id) {
      return NextResponse.json({ error: 'Du har inget abonnemang att hantera.' }, { status: 404 })
    }
    // Under introduktionsrabatten: inget planbyte, varken via bytesflödet eller portalens startsida (där byte annars
    // är möjligt). Uppsägning och betalningsmetod fungerar som vanligt.
    const introLocked = retrieveFailed || (subscription != null && introDiscountActive(subscription))
    if (action === 'change' && introLocked) return NextResponse.json({ error: INTRO_PLAN_CHANGE_BLOCKED, code: 'intro_plan_change_blocked' }, { status: 403 })
    const after = { type: 'redirect' as const, redirect: { return_url: returnUrl } }
    if (action === 'manage') {
      if (introLocked) flow = { type: 'payment_method_update', after_completion: after }
    } else if (action === 'cancel') {
      flow = { type: 'subscription_cancel', subscription_cancel: { subscription: subscription!.id }, after_completion: after }
    } else {
      // Byte till den andra betalplanen (Pro ↔ Premium) till Zoltras kontrollerade pris
      const item = subscription!.items.data[0]
      const current = planForPrice(item?.price?.id)
      const target = current === 'pro_max' ? 'pro' : 'pro_max'
      const targetPrice = priceIdFor(target)
      if (!item || !targetPrice) return NextResponse.json({ error: 'Planbyte är inte tillgängligt just nu.' }, { status: 503 })
      await assertPriceMatches(stripe, target, targetPrice)
      flow = {
        type: 'subscription_update_confirm',
        subscription_update_confirm: { subscription: subscription!.id, items: [{ id: item.id, price: targetPrice, quantity: 1 }] },
        after_completion: after,
      }
    }
    const session = await stripe.billingPortal.sessions.create({ customer: row.stripe_customer_id, return_url: returnUrl, locale: 'sv', ...(flow ? { flow_data: flow } : {}) })
    return NextResponse.json({ url: session.url })
  } catch (err) {
    if (err instanceof PriceMismatchError) console.error('[zoltra] Planbyte: Stripe-priset stämmer inte:', err.message)
    else logStripeError('Kundportalen kunde inte öppnas', err)
    return NextResponse.json({ error: 'Abonnemangshanteringen kan inte öppnas just nu. Försök igen om en stund.' }, { status: 503 })
  }
}
