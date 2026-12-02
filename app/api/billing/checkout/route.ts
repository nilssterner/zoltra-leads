import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { enforceRateLimit } from '@/lib/rateLimit'
import { serviceUnavailable } from '@/lib/usage'
import { LEGAL_VERSIONS } from '@/lib/legal'
import { getStripe, isPaidPlanId, paidPlanAvailable, stripeUserAllowed, priceIdFor, taxRateId, appBaseUrl, assertPriceMatches, assertTaxRate, PriceMismatchError, logStripeError, introCouponId, introOfferConfigured, assertIntroCoupon, IntroCouponError } from '@/lib/billing/config'
import { introOfferEligible, reserveIntroOffer } from '@/lib/billing/introOffer'
import { acquireInflight, releaseInflight } from '@/lib/costCaps'
import { PLANS } from '@/lib/plans'
import { INTRO_OFFER, INTRO_OFFER_ENDS_AT, introPrice, formatSek } from '@/lib/pricing'
import { nowMs } from '@/lib/clock'

const DAY_MS = 24 * 60 * 60 * 1000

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
  // Pilotfas i liveläge: bara uttryckligen tillåtna användare
  if (!stripeUserAllowed(userId)) {
    return NextResponse.json({ error: 'Betalplanerna går inte att teckna ännu.' }, { status: 403 })
  }
  // Zoltra Leads säljs endast till företag. Befintliga abonnemang och samtycken påverkas inte.
  if (customerType !== 'foretag') {
    return NextResponse.json({ error: 'Zoltra Leads säljs endast till företag. Bekräfta att du köper för ett företag.' }, { status: 400 })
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
    // Priset köprutan visade: med introduktionsrabatt (true) eller ordinarie pris (false). Saknas: kontrolleras inte.
    const expectIntro = typeof body.expectIntro === 'boolean' ? body.expectIntro : null
    return await createCheckout(stripe, userId, planId, priceId, customerType, expectIntro)
  } finally {
    await releaseInflight(lockKey)
  }
}

/** Köprutan visade ett annat pris än det som gäller nu: kunden får se rätt pris innan Checkout öppnas. */
function priceChanged(planId: 'pro' | 'pro_max', intro: boolean) {
  const plan = PLANS[planId]
  const error = intro
    ? `Introduktionspriset gäller för ditt konto: ${formatSek(introPrice(plan.price))} kr/mån de ${INTRO_OFFER.months} första månaderna, därefter ${formatSek(plan.price)} kr/mån. Kontrollera priset och fortsätt.`
    : `Introduktionspriset gäller inte längre. Priset är ordinarie ${formatSek(plan.price)} kr/mån. Kontrollera priset och fortsätt.`
  return NextResponse.json({ error, code: 'price_changed', introOffer: intro }, { status: 409 })
}

async function createCheckout(
  stripe: NonNullable<ReturnType<typeof getStripe>>, userId: string, planId: 'pro' | 'pro_max', priceId: string, customerType: 'foretag',
  expectIntro: boolean | null
) {
  try {
    // Säljer aldrig till ett annat pris än det Zoltra visar, och lägger bara på den svenska momsen en gång
    await assertPriceMatches(stripe, planId, priceId)
    await assertTaxRate(stripe, taxRateId()!)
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

    // Introduktionserbjudandet: bara för behöriga konton, bara medan kampanjen pågår (till 32 minuter före slutet,
    // se INTRO_CHECKOUT_MIN_MS) och bara med en kontrollerad kupong. Kan kupongen inte bekräftas startas ingen
    // Checkout alls (kunden har fått erbjudandet visat och ska inte betala ett annat pris).
    const now = nowMs()
    const couponId = introOfferConfigured(now) ? introCouponId() : null
    let intro = false
    if (couponId && await introOfferEligible(userId, sub.email)) {
      try {
        await assertIntroCoupon(stripe, couponId)
      } catch (err) {
        if (err instanceof IntroCouponError) console.error('[zoltra] Introduktionskupongen stämmer inte med erbjudandet:', err.message)
        else logStripeError('Introduktionskupongen kunde inte hämtas', err)
        return NextResponse.json({ error: 'Betalningen kan inte startas just nu eftersom introduktionspriset inte kunde bekräftas. Försök igen senare eller kontakta kontakt@zoltra.se.' }, { status: 503 })
      }
      intro = await reserveIntroOffer(userId, sub.email)
    }
    // T.ex. kampanjen tog slut eller adressen användes av ett annat konto medan köprutan var öppen
    if (expectIntro !== null && expectIntro !== intro) return priceChanged(planId, intro)
    const introFlag = intro ? '1' : '0'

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
      if (s.metadata?.planId === planId && s.metadata?.customerType === customerType && (s.metadata?.introOffer ?? '0') === introFlag && s.url) {
        return NextResponse.json({ url: s.url })
      }
      await stripe.checkout.sessions.expire(s.id)
    }

    const base = appBaseUrl()
    // Samma val inom samma minut ger samma Checkout-session (skydd mot dubbla anrop)
    const idempotencyKey = `zoltra-checkout-${userId}-${planId}-${customerType}-${introFlag}-${Math.floor(Date.now() / 60_000)}`
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: userId,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata: { userId, planId, customerType, introOffer: introFlag },
      // Pris exklusive moms + fast svensk moms 25 % (STRIPE_TAX_RATE_SE) på abonnemanget: gäller alla dess fakturor,
      // även efter planbyte i kundportalen (radens pris byts, abonnemangets momssats ligger kvar)
      subscription_data: { metadata: { userId, planId, introOffer: introFlag }, default_tax_rates: [taxRateId()!] },
      // Rabatten läggs på av servern; kunden kan inte ange egna rabattkoder
      ...(intro && couponId ? {
        discounts: [{ coupon: couponId }],
        // Kan inte slutföras efter kampanjens slut (Stripe tillåter 30 minuter till 24 timmar; standard är 24 timmar)
        ...(INTRO_OFFER_ENDS_AT.getTime() - now < DAY_MS ? { expires_at: Math.floor(INTRO_OFFER_ENDS_AT.getTime() / 1000) } : {}),
      } : {}),
      locale: 'sv',
      success_url: `${base}/?betalning=klar`,
      cancel_url: `${base}/?betalning=avbruten#pris`,
      // Faktureringsuppgifter för svenska företag samlas in i Checkout: företagsnamn och faktureringsadress krävs,
      // momsregistreringsnummer är valfritt (alla företag är inte momsregistrerade). Stripe kontrollerar bara formatet
      // och kan inte begränsa faktureringslandet före betalning – se docs/stripe.md.
      billing_address_collection: 'required' as const,
      name_collection: { business: { enabled: true } },
      tax_id_collection: { enabled: true },
      customer_update: { address: 'auto' as const, name: 'auto' as const },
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
