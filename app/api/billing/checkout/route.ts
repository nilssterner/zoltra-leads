import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { enforceRateLimit } from '@/lib/rateLimit'
import { serviceUnavailable } from '@/lib/usage'
import { LEGAL_VERSIONS } from '@/lib/legal'
import { getStripe, isPaidPlanId, paidPlanAvailable, priceIdFor, appBaseUrl, assertPriceMatches, PriceMismatchError, logStripeError } from '@/lib/billing/config'
import { acquireInflight, releaseInflight } from '@/lib/costCaps'

// Startar Stripe Checkout (testläge) för ett personligt månadsabonnemang.
// Planen aktiveras ALDRIG här eller via returadressen – bara av verifierade webhooks.
export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in för att teckna ett abonnemang.' }, { status: 401 })

  const limited = await enforceRateLimit([`checkout:${userId}`], 10, 10 * 60 * 1000)
  if (limited) return limited

  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const { planId, customerType } = body
  if (!isPaidPlanId(planId)) return NextResponse.json({ error: 'Ogiltig plan.' }, { status: 400 })
  const stripe = getStripe()
  const priceId = priceIdFor(planId)
  if (!paidPlanAvailable(planId) || !stripe || !priceId) {
    console.error('[zoltra] Checkout: Stripe är inte fullständigt konfigurerat (nyckel, webhookhemlighet eller pris saknas)')
    return NextResponse.json({ error: 'Betalplanerna går inte att teckna ännu.' }, { status: 503 })
  }
  if (customerType !== 'konsument' && customerType !== 'foretag') {
    return NextResponse.json({ error: 'Välj om du köper som privatperson eller företag.' }, { status: 400 })
  }
  if (body.acceptTerms !== true) {
    return NextResponse.json({ error: 'Du behöver godkänna abonnemangsvillkoren.' }, { status: 400 })
  }
  // Samtycke till att tjänsten börjar direkt (underlag för ångerrätt). Följderna är inte juridiskt bestämda.
  if (body.immediateStartConsent !== true) {
    return NextResponse.json({ error: 'Bekräfta att abonnemanget ska börja gälla direkt.' }, { status: 400 })
  }

  // Skydd mot dubbla klick och parallella förfrågningar (gäller mellan serverinstanser)
  const lockKey = `checkout:${userId}`
  try {
    if (!await acquireInflight(lockKey, 30)) {
      return NextResponse.json({ error: 'Betalningen håller redan på att öppnas. Vänta ett ögonblick.' }, { status: 409 })
    }
  } catch {
    return serviceUnavailable()
  }
  try {
    return await createCheckout(stripe, userId, planId, priceId, customerType)
  } finally {
    await releaseInflight(lockKey)
  }
}

async function createCheckout(
  stripe: NonNullable<ReturnType<typeof getStripe>>, userId: string, planId: 'pro' | 'pro_max', priceId: string, customerType: 'konsument' | 'foretag'
) {
  try {
    // Säljer aldrig till ett annat pris än det Zoltra visar
    await assertPriceMatches(stripe, planId, priceId)
  } catch (err) {
    if (err instanceof PriceMismatchError) console.error('[zoltra] Stripe-priset stämmer inte med Zoltras prislista:', err.message)
    else logStripeError('Stripe-priset kunde inte hämtas', err)
    return NextResponse.json({ error: 'Betalningen kan inte startas just nu eftersom priset inte kunde bekräftas. Försök igen senare eller kontakta kontakt@zoltra.se.' }, { status: 503 })
  }

  try {
    const sub = await queryOne<{ email: string; stripe_customer_id: string | null; status: string; stripe_subscription_id: string | null }>(
      `SELECT u.email, s.stripe_customer_id, s.status, s.stripe_subscription_id
       FROM users u JOIN subscriptions s ON s.user_id = u.id WHERE u.id = $1`,
      [userId]
    )
    if (!sub) return serviceUnavailable()
    if (sub.stripe_subscription_id && ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(sub.status)) {
      return NextResponse.json({ error: 'Du har redan ett abonnemang. Ändra det under Hantera abonnemang.' }, { status: 409 })
    }

    // En Stripe-kund per konto (idempotensnyckeln skyddar mot samtidiga förfrågningar)
    let customerId = sub.stripe_customer_id
    if (!customerId) {
      const customer = await stripe.customers.create(
        { email: sub.email, metadata: { userId } },
        { idempotencyKey: `zoltra-customer-${userId}` }
      )
      const linked = await queryOne<{ stripe_customer_id: string }>(
        `UPDATE subscriptions SET stripe_customer_id = COALESCE(stripe_customer_id, $2), updated_at = NOW()
         WHERE user_id = $1 RETURNING stripe_customer_id`,
        [userId, customer.id]
      )
      customerId = linked?.stripe_customer_id ?? customer.id
    }

    // Högst en öppen Checkout per kund, så att två flikar inte kan ge två abonnemang: samma val återanvänds,
    // andra avslutas innan en ny skapas. Kan en inte avslutas (t.ex. betalas den just nu) skapas ingen ny.
    const open = await stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 10 })
    for (const s of open.data) {
      if (s.metadata?.planId === planId && s.metadata?.customerType === customerType && s.url) return NextResponse.json({ url: s.url })
      await stripe.checkout.sessions.expire(s.id)
    }

    const automaticTax = process.env.STRIPE_AUTOMATIC_TAX === '1'
    const base = appBaseUrl()
    // Samma val inom samma minut ger samma Checkout-session (skydd mot dubbla anrop)
    const idempotencyKey = `zoltra-checkout-${userId}-${planId}-${customerType}-${Math.floor(Date.now() / 60_000)}`
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: userId,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata: { userId, planId, customerType },
      subscription_data: { metadata: { userId, planId } },
      locale: 'sv',
      success_url: `${base}/?betalning=klar`,
      cancel_url: `${base}/?betalning=avbruten#pris`,
      ...(automaticTax ? { automatic_tax: { enabled: true }, billing_address_collection: 'required' as const } : {}),
      ...(customerType === 'foretag' ? { tax_id_collection: { enabled: true } } : {}),
      ...(automaticTax || customerType === 'foretag' ? { customer_update: { address: 'auto' as const, name: 'auto' as const } } : {}),
    }, { idempotencyKey })

    await queryOne(
      `INSERT INTO billing_consents (user_id, plan_id, customer_type, terms_version, immediate_start_consent, checkout_session_id)
       VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (checkout_session_id) DO NOTHING`,
      [userId, planId, customerType, LEGAL_VERSIONS.abonnemangsvillkor, true, session.id]
    )
    return NextResponse.json({ url: session.url })
  } catch (err) {
    logStripeError('Checkout kunde inte skapas', err)
    return NextResponse.json({ error: 'Betalningen kunde inte startas. Försök igen om en stund.' }, { status: 503 })
  }
}
