import { fetchCalls, mockFetch, resetFetchCalls, sentEmails, emailControl } from './setup'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { BASE, request, startTestDatabase, load, createVerifiedUser, type TestDb } from './helpers'
import Pricing from '@/components/Pricing'
import CheckoutPanel from '@/components/CheckoutPanel'
import Faq from '@/components/Faq'
import Abonnemangsvillkor from '@/app/abonnemangsvillkor/page'
import { introPrice, introOfferEndsAt, INTRO_OFFER_ENDS_AT, INTRO_CHECKOUT_MIN_MS } from '@/lib/pricing'
import type * as Clock from '@/lib/clock'
import { LEGAL_VERSIONS } from '@/lib/legal'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as WebhookRoute from '@/app/api/stripe/webhook/route'
import type * as CheckoutRoute from '@/app/api/billing/checkout/route'
import type * as StatusRoute from '@/app/api/billing/status/route'
import type * as PortalRoute from '@/app/api/billing/portal/route'
import type * as DeleteRoute from '@/app/api/account/delete/route'
import type * as Config from '@/lib/billing/config'
import type * as Usage from '@/lib/usage'

// Stripe i testläge: mockade API-svar och signerade testhändelser. Inga riktiga betalningar eller anrop.

const ENV = {
  STRIPE_SECRET_KEY: 'sk_test_zoltra_dummy',
  STRIPE_WEBHOOK_SECRET: 'whsec_zoltra_test',
  STRIPE_PRICE_PRO: 'price_pro_test',
  STRIPE_PRICE_PREMIUM: 'price_premium_test',
  STRIPE_TAX_RATE_SE: 'txr_se_test',
}
let db: TestDb
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let webhook: typeof WebhookRoute.POST
let usage: typeof Usage
let config: typeof Config
let clock: typeof Clock
const stripeRequests: { url: string; body: string }[] = []
let eventCounter = 0
// Objekt som Stripe-API:t returnerar i testerna (abonnemang att hämta, händelser att synkronisera)
const STRIPE_SUBSCRIPTIONS: Record<string, unknown> = {}
/** Övriga GET-svar från Stripe, nyckel = del av adressen (t.ex. '/v1/charges?customer=cus_x') */
const STRIPE_GET: Record<string, unknown> = {}
const STRIPE_EVENTS: unknown[] = []
// Checkout-sessioner i den mockade Stripe-kontot (skapade, listade och avslutade)
type MockSession = { id: string; status: string; customer: string | null; metadata: Record<string, string | null>; url: string; failExpire?: boolean; coupon?: string | null }
const CHECKOUT_SESSIONS: MockSession[] = []
// Prisobjekt i Stripe, uppsatta som i testkontot: 899 / 1 499 kr exklusive moms
const PRICES: Record<string, { unit_amount: number; tax_behavior: string }> = {
  price_pro_test: { unit_amount: 89900, tax_behavior: 'exclusive' },
  price_premium_test: { unit_amount: 149900, tax_behavior: 'exclusive' },
  price_pro_inklusive: { unit_amount: 89900, tax_behavior: 'inclusive' }, // momsen skulle räknas två gånger – fel
  price_pro_moms_pa_lagd: { unit_amount: 112375, tax_behavior: 'exclusive' }, // 25 % redan pålagt i beloppet – fel
}
// Momssatser i Stripe: den svenska (25 %, exklusive, SE) och flera som avviker
const TAX_RATES: Record<string, Record<string, unknown>> = {
  txr_se_test: { object: 'tax_rate', active: true, percentage: 25, inclusive: false, country: 'SE' },
  txr_inklusive: { object: 'tax_rate', active: true, percentage: 25, inclusive: true, country: 'SE' },
  txr_tolv: { object: 'tax_rate', active: true, percentage: 12, inclusive: false, country: 'SE' },
  txr_norge: { object: 'tax_rate', active: true, percentage: 25, inclusive: false, country: 'NO' },
  txr_inaktiv: { object: 'tax_rate', active: false, percentage: 25, inclusive: false, country: 'SE' },
}
// Kuponger i Stripe för introduktionserbjudandet: en korrekt och flera som avviker
const INTRO_COUPON = { object: 'coupon', valid: true, percent_off: 20, amount_off: null, duration: 'repeating', duration_in_months: 2, applies_to: null }
const COUPONS: Record<string, Record<string, unknown>> = {
  intro_ok: INTRO_COUPON,
  intro_25: { ...INTRO_COUPON, percent_off: 25 },
  intro_once: { ...INTRO_COUPON, duration: 'once', duration_in_months: null },
  intro_3man: { ...INTRO_COUPON, duration_in_months: 3 },
  intro_1man: { ...INTRO_COUPON, duration_in_months: 1 },
  intro_ogiltig: { ...INTRO_COUPON, valid: false },
  intro_belopp: { ...INTRO_COUPON, percent_off: null, amount_off: 17980, currency: 'sek' },
  intro_produkt: { ...INTRO_COUPON, applies_to: { products: ['prod_pro'] } },
}
const now = Math.floor(Date.now() / 1000)
const DAY = 86400

before(async () => {
  Object.assign(process.env, ENV)
  const started = await startTestDatabase()
  db = started.db
  stopDb = started.stop
  authRoute = load('@/app/api/auth/[...all]/route')
  webhook = load<typeof WebhookRoute>('@/app/api/stripe/webhook/route').POST
  usage = load('@/lib/usage')
  config = load('@/lib/billing/config')
  clock = load('@/lib/clock')
})
after(async () => {
  for (const key of Object.keys(ENV)) delete process.env[key]
  clock.setNowForTests(null)
  mockFetch(null)
  await stopDb()
})
beforeEach(() => {
  Object.assign(process.env, ENV)
  delete process.env.STRIPE_INTRO_COUPON
  // Kampanjen pågår (30 dagar före slutet), så att testerna inte beror på dagens datum
  clock.setNowForTests(INTRO_OFFER_ENDS_AT.getTime() - 30 * DAY * 1000)
  resetFetchCalls()
  stripeRequests.length = 0
  CHECKOUT_SESSIONS.length = 0
  mockFetch(async (url, init) => {
    if (!url.startsWith('https://api.stripe.com/')) return undefined
    const body = String(init?.body ?? '')
    stripeRequests.push({ url, body })
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
    const getKey = Object.keys(STRIPE_GET).find(k => url.includes(k))
    if (getKey && (init?.method ?? 'GET') === 'GET') return json(STRIPE_GET[getKey])
    if (url.endsWith('/v1/customers')) return json({ id: `cus_${new URLSearchParams(body).get('metadata[userId]')?.slice(0, 8)}`, object: 'customer' })
    if (url.endsWith('/v1/checkout/sessions')) {
      const p = new URLSearchParams(body)
      const session = { id: `cs_test_${stripeRequests.length}`, object: 'checkout.session', status: 'open', customer: p.get('customer'),
        metadata: { planId: p.get('metadata[planId]'), customerType: p.get('metadata[customerType]'), introOffer: p.get('metadata[introOffer]') },
        coupon: p.get('discounts[0][coupon]'), url: 'https://checkout.stripe.com/c/pay/cs_test' }
      CHECKOUT_SESSIONS.push(session)
      return json(session)
    }
    if (url.includes('/v1/checkout/sessions?')) {
      const q = new URL(url).searchParams
      const data = CHECKOUT_SESSIONS.filter(cs => cs.customer === q.get('customer') && cs.status === q.get('status')).map(cs => ({ ...cs, object: 'checkout.session' }))
      return json({ object: 'list', data, has_more: false, url: '/v1/checkout/sessions' })
    }
    const expireId = url.match(/\/v1\/checkout\/sessions\/([^/?]+)\/expire$/)?.[1]
    if (expireId) {
      const cs = CHECKOUT_SESSIONS.find(x => x.id === expireId)
      if (!cs || cs.status !== 'open' || cs.failExpire) {
        return new Response(JSON.stringify({ error: { type: 'invalid_request_error', message: 'Only open sessions can be expired.' } }), { status: 400, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
      }
      cs.status = 'expired'
      return json({ ...cs, object: 'checkout.session' })
    }
    const subMatch = url.match(/\/v1\/subscriptions\/([^/?]+)(?:\?|$)/)?.[1]
    if (subMatch && STRIPE_SUBSCRIPTIONS[subMatch]) return json(STRIPE_SUBSCRIPTIONS[subMatch])
    if (url.includes('/v1/events')) {
      // Som Stripe: bara händelser från och med created[gte], nyast först
      const since = Number(new URL(url).searchParams.get('created[gte]') ?? 0)
      const data = (STRIPE_EVENTS as { created: number }[]).filter(e => e.created >= since).reverse()
      return json({ object: 'list', data, has_more: false, url: '/v1/events' })
    }
    const price = url.match(/\/v1\/prices\/([^/?]+)/)?.[1]
    const taxRate = url.match(/\/v1\/tax_rates\/([^/?]+)/)?.[1]
    if (taxRate && TAX_RATES[taxRate]) return json({ id: taxRate, ...TAX_RATES[taxRate] })
    if (price && PRICES[price]) return json({ id: price, object: 'price', active: true, currency: 'sek', type: 'recurring', recurring: { interval: 'month', interval_count: 1 }, ...PRICES[price] })
    const couponId = url.match(/\/v1\/coupons\/([^/?]+)/)?.[1]
    if (couponId) {
      return COUPONS[couponId] ? json({ id: couponId, ...COUPONS[couponId] })
        : new Response(JSON.stringify({ error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such coupon' } }), { status: 404, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
    }
    if (url.endsWith('/v1/billing_portal/sessions')) return json({ id: 'bps_test', object: 'billing_portal.session', url: 'https://billing.stripe.com/p/session/test' })
    return undefined
  })
})

// ─── Hjälpfunktioner ───────────────────────────────────────────────────────

async function userId(email: string): Promise<string> {
  return (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0].id
}

function event(type: string, object: Record<string, unknown>, created = now, id = `evt_${++eventCounter}`) {
  return { id, object: 'event', type, created, api_version: '2026-08-26.dahlia', livemode: false, data: { object } }
}

const subscription = (o: { id: string; customer: string; userId?: string; status?: string; price?: string; start?: number; end?: number; cancel?: boolean; cancelAt?: number | null }) => ({
  id: o.id, object: 'subscription', customer: o.customer, status: o.status ?? 'active', cancel_at_period_end: o.cancel ?? false, cancel_at: o.cancelAt ?? null,
  metadata: o.userId ? { userId: o.userId } : {},
  items: { data: [{ price: { id: o.price ?? ENV.STRIPE_PRICE_PRO }, current_period_start: o.start ?? now - DAY, current_period_end: o.end ?? now + 29 * DAY }] },
})

const line = (price: string, amount: number, end: number, start = end - 30 * DAY) =>
  ({ amount, period: { start, end }, pricing: { type: 'price_details', price_details: { price } } })

// Faktureringsuppgifter från Checkout: endast svenska företag (lib/billing/webhook.ts håller annars inne förmånerna)
const SWEDISH_BUYER = { address: { country: 'SE' } }
const invoice = (subId: string, customer: string, end: number, lines = [line(ENV.STRIPE_PRICE_PRO, 89900, end)]) => ({
  id: `in_${++eventCounter}`, object: 'invoice', customer, customer_address: { country: 'SE' },
  parent: { subscription_details: { subscription: subId } },
  lines: { data: lines },
})

async function send(evt: ReturnType<typeof event>, secret = ENV.STRIPE_WEBHOOK_SECRET) {
  const payload = JSON.stringify(evt)
  const signature = config.getStripe()!.webhooks.generateTestHeaderString({ payload, secret })
  const res = await webhook(new NextRequest(`${BASE}/api/stripe/webhook`, {
    method: 'POST', headers: { 'stripe-signature': signature, 'content-type': 'application/json' }, body: payload,
  }))
  return { status: res.status, body: await res.json() }
}

async function plan(email: string) {
  const quota = await usage.getUserQuota(await userId(email))
  return { planId: quota.planId, creditsLimit: quota.creditsLimit, creditsUsed: quota.creditsUsed }
}

/** Kund + aktivt, betalt Pro-abonnemang via verifierade händelser. */
async function subscribe(email: string, customer: string, subId: string, at = now) {
  const uid = await userId(email)
  await send(event('checkout.session.completed', { id: `cs_${subId}`, object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer, subscription: subId, client_reference_id: uid }, at))
  await send(event('customer.subscription.created', subscription({ id: subId, customer, userId: uid }), at))
  await send(event('invoice.paid', invoice(subId, customer, now + 29 * DAY), at))
  return uid
}

const checkout = (cookie: string, body: Record<string, unknown>) =>
  load<typeof CheckoutRoute>('@/app/api/billing/checkout/route').POST(request('/api/billing/checkout', { body, cookie }))
const VALID_CHECKOUT = { planId: 'pro', customerType: 'foretag', acceptTerms: true, immediateStartConsent: true }

// ─── Konfiguration ─────────────────────────────────────────────────────────

test('endast testnycklar används lokalt; utan nycklar går inget att köpa', () => {
  assert.equal(config.stripeConfigured(), true)
  assert.equal(config.paidPlanAvailable('pro'), true)
  process.env.STRIPE_SECRET_KEY = 'sk_live_riktig'
  assert.equal(config.stripeConfigured(), false, 'live-nyckel nekas utanför produktion')
  assert.equal(config.getStripe(), null)
  delete process.env.STRIPE_SECRET_KEY
  assert.equal(config.paidPlanAvailable('pro'), false)
  assert.equal(config.planForPrice('price_pro_test'), 'pro')
  assert.equal(config.planForPrice('price_okant'), null)
})

test('prissidan: köpknapp bara när planen är köpbar enligt servern', () => {
  const closed = renderToStaticMarkup(createElement(Pricing))
  assert.match(closed, /Går inte att teckna ännu/)
  assert.ok(!/Välj Pro/.test(closed))
  const open = renderToStaticMarkup(Pricing({ available: { pro: true, pro_max: true }, onChoose: () => {} }))
  assert.match(open, /Välj Pro/)
  assert.match(open, /Välj Premium/)
})

// ─── Checkout ──────────────────────────────────────────────────────────────

test('checkout kräver inloggning, företagskund, villkor och samtycke – och nycklar', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-val@example.se')
  const anon = await load<typeof CheckoutRoute>('@/app/api/billing/checkout/route').POST(request('/api/billing/checkout', { body: VALID_CHECKOUT }))
  assert.equal(anon.status, 401)
  for (const [field, value] of [['planId', 'free'], ['customerType', 'annan'], ['customerType', 'konsument'], ['customerType', null], ['acceptTerms', false], ['immediateStartConsent', false]] as const) {
    assert.equal((await checkout(cookie, { ...VALID_CHECKOUT, [field]: value })).status, 400, field)
  }
  delete process.env.STRIPE_SECRET_KEY
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 503)
  assert.equal(fetchCalls.length, 0, 'inga Stripe-anrop utan nycklar')
})

test('checkout skapar en kund per konto och sparar samtycket; planen aktiveras inte av returadressen', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-kop@example.se')
  const uid = await userId('stripe-kop@example.se')
  const res = await checkout(cookie, { ...VALID_CHECKOUT, customerType: 'foretag' })
  assert.equal(res.status, 200)
  assert.equal((await res.json()).url, 'https://checkout.stripe.com/c/pay/cs_test')

  const session = new URLSearchParams(stripeRequests.find(r => r.url.endsWith('/checkout/sessions'))!.body)
  assert.equal(session.get('client_reference_id'), uid)
  assert.equal(session.get('mode'), 'subscription')
  assert.equal(session.get('line_items[0][price]'), ENV.STRIPE_PRICE_PRO)
  assert.equal(session.get('subscription_data[metadata][userId]'), uid)
  assert.equal(session.get('tax_id_collection[enabled]'), 'true', 'företag kan ange momsregistreringsnummer')
  // Faktureringsuppgifter för företag och fast svensk moms på abonnemanget (inte Stripe Tax)
  assert.equal(session.get('billing_address_collection'), 'required')
  assert.equal(session.get('name_collection[business][enabled]'), 'true')
  assert.equal(session.get('subscription_data[default_tax_rates][0]'), ENV.STRIPE_TAX_RATE_SE)
  assert.equal(session.get('automatic_tax[enabled]'), null)
  assert.equal(session.get('line_items[0][tax_rates][0]'), null, 'momsen läggs bara på en gång')
  assert.match(session.get('success_url')!, /betalning=klar/)

  const { rows } = await db.query<{ customer_type: string; immediate_start_consent: boolean; terms_version: string }>(
    'SELECT customer_type, immediate_start_consent, terms_version FROM billing_consents WHERE user_id = $1', [uid]
  )
  assert.deepEqual({ ...rows[0] }, { customer_type: 'foretag', immediate_start_consent: true, terms_version: LEGAL_VERSIONS.abonnemangsvillkor })
  // Kunden är kopplad, men utan betalning gäller Free
  assert.equal((await db.query<{ c: string }>('SELECT stripe_customer_id AS c FROM subscriptions WHERE user_id = $1', [uid])).rows[0].c, `cus_${uid.slice(0, 8)}`)
  assert.equal((await plan('stripe-kop@example.se')).planId, 'free')

  // Andra försöket återanvänder kunden
  stripeRequests.length = 0
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
  assert.ok(!stripeRequests.some(r => r.url.endsWith('/v1/customers')))
})

// ─── Webhooks ──────────────────────────────────────────────────────────────

test('webhook: ogiltig signatur eller saknad konfiguration ändrar ingenting', async () => {
  await createVerifiedUser(authRoute, 'stripe-sig@example.se')
  const uid = await userId('stripe-sig@example.se')
  const evt = event('customer.subscription.created', subscription({ id: 'sub_sig', customer: 'cus_sig', userId: uid }))
  assert.equal((await send(evt, 'whsec_fel')).status, 400)
  const unsigned = await webhook(new NextRequest(`${BASE}/api/stripe/webhook`, { method: 'POST', body: JSON.stringify(evt) }))
  assert.equal(unsigned.status, 400)
  assert.equal((await db.query('SELECT 1 FROM stripe_events WHERE id = $1', [evt.id])).rows.length, 0)
  delete process.env.STRIPE_WEBHOOK_SECRET
  const unconfigured = await webhook(new NextRequest(`${BASE}/api/stripe/webhook`, { method: 'POST', headers: { 'stripe-signature': 't=1,v1=x' }, body: '{}' }))
  assert.equal(unconfigured.status, 503)
})

test('köp: planen gäller först när perioden är betald; krediter 1 300 för Pro', async () => {
  await createVerifiedUser(authRoute, 'stripe-pro@example.se')
  const uid = await userId('stripe-pro@example.se')
  await send(event('checkout.session.completed', { id: 'cs_pro', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_pro', subscription: 'sub_pro', client_reference_id: uid }))
  await send(event('customer.subscription.created', subscription({ id: 'sub_pro', customer: 'cus_pro', userId: uid, status: 'incomplete' })))
  assert.equal((await plan('stripe-pro@example.se')).planId, 'free')
  await send(event('customer.subscription.updated', subscription({ id: 'sub_pro', customer: 'cus_pro', userId: uid }), now + 1))
  assert.equal((await plan('stripe-pro@example.se')).planId, 'free', 'aktiv men obetald period ger inga krediter')
  assert.equal((await send(event('invoice.paid', invoice('sub_pro', 'cus_pro', now + 29 * DAY)))).body.result, 'processed')
  assert.deepEqual(await plan('stripe-pro@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 0 })
})

test('idempotens: samma händelse flera gånger, även samtidigt, tillämpas en gång', async () => {
  await createVerifiedUser(authRoute, 'stripe-idem@example.se')
  const uid = await userId('stripe-idem@example.se')
  const evt = event('customer.subscription.created', subscription({ id: 'sub_idem', customer: 'cus_idem', userId: uid }))
  const results = await Promise.all(Array.from({ length: 5 }, () => send(evt)))
  assert.deepEqual(results.map(r => r.body.result).sort(), ['duplicate', 'duplicate', 'duplicate', 'duplicate', 'processed'])
  assert.equal((await send(evt)).body.result, 'duplicate')
})

test('felordning: äldre händelse skriver inte över nyare; faktura före koppling försöks igen', async () => {
  await createVerifiedUser(authRoute, 'stripe-ordning@example.se')
  const uid = await userId('stripe-ordning@example.se')
  // Fakturan kommer innan kunden är kopplad → 500 så att Stripe försöker igen, och händelsen registreras inte
  const early = event('invoice.paid', invoice('sub_ord', 'cus_ord', now + 29 * DAY))
  assert.equal((await send(early)).status, 500)
  assert.equal((await db.query('SELECT 1 FROM stripe_events WHERE id = $1', [early.id])).rows.length, 0)

  await send(event('customer.subscription.updated', subscription({ id: 'sub_ord', customer: 'cus_ord', userId: uid, cancel: true }), now + 100))
  const stale = await send(event('customer.subscription.updated', subscription({ id: 'sub_ord', customer: 'cus_ord', userId: uid, cancel: false }), now + 50))
  assert.equal(stale.body.result, 'ignored')
  assert.equal((await db.query<{ c: boolean }>('SELECT cancel_at_period_end AS c FROM subscriptions WHERE user_id = $1', [uid])).rows[0].c, true)

  // Stripe skickar fakturan igen – nu går den att koppla
  assert.equal((await send(early)).body.result, 'processed')
  assert.equal((await plan('stripe-ordning@example.se')).planId, 'pro')
})

test('förnyelse: nya krediter en gång per betald period; planen gäller medan förnyelsen betalas', async () => {
  await createVerifiedUser(authRoute, 'stripe-fornyelse@example.se')
  const uid = await subscribe('stripe-fornyelse@example.se', 'cus_forn', 'sub_forn')
  assert.ok((await usage.reserveUsage(uid, 'emailGeneration')).ok)
  assert.equal((await plan('stripe-fornyelse@example.se')).creditsUsed, 1)

  // Ny period startar men fakturan är inte betald ännu
  // (förra perioden startade now - 1 dygn; den nya startar nu)
  const nextStart = now
  const nextEnd = nextStart + 30 * DAY
  await send(event('customer.subscription.updated', subscription({ id: 'sub_forn', customer: 'cus_forn', start: nextStart, end: nextEnd }), now + 10))
  // Respitperiod: Stripe drar betalningen först efter ungefär en timme – kunden blir inte Free under tiden,
  // men har bara föregående periods saldo tills betalningen är bekräftad
  assert.deepEqual(await plan('stripe-fornyelse@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 1 })

  const paid = event('invoice.paid', invoice('sub_forn', 'cus_forn', nextEnd))
  await send(paid)
  assert.deepEqual(await plan('stripe-fornyelse@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 0 })
  // Samma faktura igen ger inga extra krediter
  assert.equal((await send(paid)).body.result, 'duplicate')
  assert.equal((await plan('stripe-fornyelse@example.se')).creditsLimit, 1300)
})

test('misslyckad betalning, nedgradering, uppsägning och avslut', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-status@example.se')
  const uid = await subscribe('stripe-status@example.se', 'cus_stat', 'sub_stat')

  // Uppgradering till Premium i kundportalen: högre gräns först när mellanskillnaden är betald
  await send(event('customer.subscription.updated', subscription({ id: 'sub_stat', customer: 'cus_stat', price: ENV.STRIPE_PRICE_PREMIUM }), now + 1))
  assert.deepEqual(await plan('stripe-status@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 0 })
  await send(event('invoice.paid', invoice('sub_stat', 'cus_stat', now + 29 * DAY, [
    line(ENV.STRIPE_PRICE_PREMIUM, 52000, now + 29 * DAY), line(ENV.STRIPE_PRICE_PRO, -31000, now + 29 * DAY),
  ])))
  assert.equal((await plan('stripe-status@example.se')).creditsLimit, 3000)
  // Okänt pris ändrar ingenting
  assert.equal((await send(event('customer.subscription.updated', subscription({ id: 'sub_stat', customer: 'cus_stat', price: 'price_okant' }), now + 2))).body.result, 'ignored')
  assert.equal((await plan('stripe-status@example.se')).planId, 'pro_max')

  await send(event('invoice.payment_failed', invoice('sub_stat', 'cus_stat', now + 29 * DAY)))
  await send(event('customer.subscription.updated', subscription({ id: 'sub_stat', customer: 'cus_stat', status: 'past_due', price: ENV.STRIPE_PRICE_PREMIUM }), now + 3))
  assert.equal((await plan('stripe-status@example.se')).planId, 'free')
  const status = await (await load<typeof StatusRoute>('@/app/api/billing/status/route').GET(request('/api/billing/status', { cookie }))).json()
  assert.equal(status.subscription.paymentFailed, true)
  assert.equal(status.subscription.status, 'past_due')

  // Betalningen lyckas, sedan uppsägning vid periodens slut: planen gäller till dess
  await send(event('invoice.paid', invoice('sub_stat', 'cus_stat', now + 29 * DAY)))
  await send(event('customer.subscription.updated', subscription({ id: 'sub_stat', customer: 'cus_stat', price: ENV.STRIPE_PRICE_PREMIUM, cancel: true }), now + 4))
  assert.equal((await plan('stripe-status@example.se')).planId, 'pro_max')
  // Radering av kontot är tillåten när uppsägningen är gjord
  await send(event('customer.subscription.deleted', subscription({ id: 'sub_stat', customer: 'cus_stat', price: ENV.STRIPE_PRICE_PREMIUM, status: 'canceled' }), now + 5))
  assert.equal((await plan('stripe-status@example.se')).planId, 'free')
  assert.equal((await db.query<{ s: string }>('SELECT status AS s FROM subscriptions WHERE user_id = $1', [uid])).rows[0].s, 'canceled')
})

test('endast svenska företag: faktureringsland utanför SE eller saknat ger inga förmåner och registreras för granskning', async () => {
  const reviews = async (uid: string) => (await db.query<{ type: string; resolved_at: Date | null }>(
    `SELECT type, resolved_at FROM billing_reviews WHERE user_id = $1 ORDER BY id`, [uid])).rows
  const at = now
  // Checkout med tyskt faktureringsland: fakturan (även med svensk adress) ger ingen betald plan
  await createVerifiedUser(authRoute, 'stripe-land-de@example.se')
  const de = await userId('stripe-land-de@example.se')
  await send(event('checkout.session.completed', { id: 'cs_de', object: 'checkout.session', mode: 'subscription',
    customer_details: { address: { country: 'DE' } }, customer: 'cus_de', subscription: 'sub_de', client_reference_id: de }, at))
  await send(event('customer.subscription.created', subscription({ id: 'sub_de', customer: 'cus_de', userId: de }), at))
  const paid = await send(event('invoice.paid', invoice('sub_de', 'cus_de', now + 29 * DAY), at))
  assert.equal(paid.status, 200, 'ingen ny leverans från Stripe behövs')
  assert.equal((await plan('stripe-land-de@example.se')).planId, 'free', 'inga betalda förmåner')
  assert.deepEqual((await reviews(de)).map(r => r.type), ['billing_country'])
  // Fakturan saknar land eller har ett annat land: hålls inne och registreras
  await createVerifiedUser(authRoute, 'stripe-land-no@example.se')
  const no = await userId('stripe-land-no@example.se')
  await send(event('checkout.session.completed', { id: 'cs_no', object: 'checkout.session', mode: 'subscription',
    customer_details: SWEDISH_BUYER, customer: 'cus_no', subscription: 'sub_no', client_reference_id: no }, at))
  await send(event('customer.subscription.created', subscription({ id: 'sub_no', customer: 'cus_no', userId: no }), at))
  await send(event('invoice.paid', { ...invoice('sub_no', 'cus_no', now + 29 * DAY), customer_address: { country: 'NO' } }, at))
  assert.equal((await plan('stripe-land-no@example.se')).planId, 'free')
  await send(event('invoice.paid', { ...invoice('sub_no', 'cus_no', now + 29 * DAY), customer_address: null }, at))
  assert.equal((await plan('stripe-land-no@example.se')).planId, 'free', 'saknat land ger inga förmåner')
  assert.equal((await reviews(no)).length, 1, 'ett ärende per konto, även vid flera fakturor')
  // resolved_at ensamt släpper inte spärren, inte heller en ny svensk faktura (framtida period)
  await db.query(`UPDATE billing_reviews SET resolved_at = now() WHERE user_id = $1`, [no])
  await send(event('invoice.paid', invoice('sub_no', 'cus_no', now + 29 * DAY), at))
  assert.equal((await plan('stripe-land-no@example.se')).planId, 'free', 'resolved_at släpper inte spärren')
  // Uttryckligt godkännande: den redan betalda perioden gäller direkt, utan ny betalning
  await db.query(`UPDATE billing_reviews SET decision = 'approved', decided_at = now(), decided_by = 'admin', decision_audit_id = gen_random_uuid() WHERE user_id = $1`, [no])
  assert.equal((await plan('stripe-land-no@example.se')).planId, 'pro')
  // Avvisat: aldrig förmåner, inte heller efter Stripe-verifiering
  await db.query(`UPDATE billing_reviews SET decision = 'rejected', decided_at = now(), decided_by = 'admin', decision_audit_id = gen_random_uuid() WHERE user_id = $1`, [de])
  await send(event('invoice.paid', invoice('sub_de', 'cus_de', now + 59 * DAY), at))
  assert.equal((await plan('stripe-land-de@example.se')).planId, 'free', 'avvisat köp ger aldrig förmåner')
  await db.query(`UPDATE billing_reviews SET stripe_verified_at = now(), stripe_verified_by = 'admin', stripe_verified_audit_id = gen_random_uuid() WHERE user_id = $1`, [de])
  assert.equal((await plan('stripe-land-de@example.se')).planId, 'free')
  assert.ok(!stripeRequests.some(r => r.url.includes('/v1/refunds')), 'ingen automatisk återbetalning')
})

test('kontoisolering: en Stripe-kund kopplas aldrig om till ett annat konto', async () => {
  await createVerifiedUser(authRoute, 'stripe-agare@example.se')
  await createVerifiedUser(authRoute, 'stripe-annan@example.se')
  await subscribe('stripe-agare@example.se', 'cus_iso', 'sub_iso')
  const other = await userId('stripe-annan@example.se')

  // Checkout för en annan användare med samma kund ignoreras
  assert.equal((await send(event('checkout.session.completed', { id: 'cs_iso2', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_iso', subscription: 'sub_iso2', client_reference_id: other }))).body.result, 'ignored')
  // Metadata med fel användare ändrar inte ägaren: kunden avgör
  await send(event('customer.subscription.updated', subscription({ id: 'sub_iso', customer: 'cus_iso', userId: other, price: ENV.STRIPE_PRICE_PREMIUM }), now + 1))
  await send(event('invoice.paid', invoice('sub_iso', 'cus_iso', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PREMIUM, 60000, now + 29 * DAY)])))
  assert.equal((await plan('stripe-agare@example.se')).planId, 'pro_max')
  assert.equal((await plan('stripe-annan@example.se')).planId, 'free')
  assert.equal((await db.query('SELECT 1 FROM subscriptions WHERE user_id = $1 AND stripe_customer_id IS NOT NULL', [other])).rows.length, 0)
})

test('befintligt abonnemang: nytt köp nekas, kundportal öppnas, kontoradering kräver uppsägning', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-portal@example.se')
  await subscribe('stripe-portal@example.se', 'cus_portal', 'sub_portal')
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 409)

  const portal = await load<typeof PortalRoute>('@/app/api/billing/portal/route').POST(request('/api/billing/portal', { method: 'POST', cookie }))
  assert.equal(portal.status, 200)
  assert.equal((await portal.json()).url, 'https://billing.stripe.com/p/session/test')
  assert.equal(new URLSearchParams(stripeRequests.at(-1)!.body).get('customer'), 'cus_portal')

  const del = await load<typeof DeleteRoute>('@/app/api/account/delete/route').POST(
    request('/api/account/delete', { body: { password: 'säkert-lösenord-123', confirmation: 'RADERA' }, cookie })
  )
  assert.equal(del.status, 409)
  assert.match((await del.json()).error, /Säg upp ditt abonnemang/)
})

test('kassan säljer bara med priser exklusive moms (899 / 1 499 kr) och den svenska momssatsen 25 %', async () => {
  const { priceMismatch, taxRateMismatch } = config
  const price = (unit_amount: number, tax_behavior: string, extra = {}) =>
    ({ active: true, currency: 'sek', type: 'recurring', recurring: { interval: 'month', interval_count: 1 }, unit_amount, tax_behavior, ...extra }) as never
  assert.equal(priceMismatch('pro', price(89900, 'exclusive')), null)
  assert.equal(priceMismatch('pro_max', price(149900, 'exclusive')), null)
  // Momsen får inte läggas på två gånger: priser inklusive moms eller med momsen i beloppet avvisas
  assert.match(priceMismatch('pro', price(89900, 'inclusive'))!, /inte exklusive moms/)
  assert.match(priceMismatch('pro', price(112375, 'exclusive'))!, /beloppet stämmer inte/)
  assert.match(priceMismatch('pro', price(89900, 'unspecified'))!, /inte exklusive moms/)
  assert.match(priceMismatch('pro', price(89900, 'exclusive', { currency: 'eur' }))!, /SEK/)
  assert.match(priceMismatch('pro', price(89900, 'exclusive', { recurring: { interval: 'year', interval_count: 1 } }))!, /månadsvis/)
  assert.match(priceMismatch('pro', price(89900, 'exclusive', { active: false }))!, /inaktivt/)
  // Momssatsen: aktiv, 25 %, exklusive, Sverige
  assert.equal(taxRateMismatch(TAX_RATES.txr_se_test as never), null)
  assert.match(taxRateMismatch(TAX_RATES.txr_inklusive as never)!, /inklusive/)
  assert.match(taxRateMismatch(TAX_RATES.txr_tolv as never)!, /25 %/)
  assert.match(taxRateMismatch(TAX_RATES.txr_norge as never)!, /Sverige/)
  assert.match(taxRateMismatch(TAX_RATES.txr_inaktiv as never)!, /inaktiv/)

  const cookie = await createVerifiedUser(authRoute, 'stripe-pris@example.se')
  for (const wrongPrice of ['price_pro_inklusive', 'price_pro_moms_pa_lagd']) {
    process.env.STRIPE_PRICE_PRO = wrongPrice
    const wrong = await checkout(cookie, VALID_CHECKOUT)
    assert.equal(wrong.status, 503)
    assert.match((await wrong.json()).error, /priset inte kunde bekräftas/)
  }
  process.env.STRIPE_PRICE_PRO = ENV.STRIPE_PRICE_PRO
  for (const wrongRate of ['txr_inklusive', 'txr_tolv', 'txr_norge', 'txr_inaktiv']) {
    process.env.STRIPE_TAX_RATE_SE = wrongRate
    const wrong = await checkout(cookie, VALID_CHECKOUT)
    assert.equal(wrong.status, 503, wrongRate)
  }
  // Utan momssats, eller med Stripe Tax påslaget samtidigt, går betalplanerna inte att teckna
  delete process.env.STRIPE_TAX_RATE_SE
  assert.equal(config.paidPlanAvailable('pro'), false)
  process.env.STRIPE_TAX_RATE_SE = ENV.STRIPE_TAX_RATE_SE
  process.env.STRIPE_AUTOMATIC_TAX = '1'
  assert.equal(config.paidPlanAvailable('pro'), false, 'momsen får inte räknas två gånger')
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 503)
  delete process.env.STRIPE_AUTOMATIC_TAX
  assert.equal(config.paidPlanAvailable('pro'), true)
  assert.ok(!stripeRequests.some(r => r.url.endsWith('/v1/checkout/sessions')), 'ingen Checkout med fel pris eller moms')
})

test('Free till Pro och Free till Premium: rätt pris i Checkout, returadress på localhost', async () => {
  for (const [planId, priceId, email] of [['pro', ENV.STRIPE_PRICE_PRO, 'stripe-tillpro@example.se'], ['pro_max', ENV.STRIPE_PRICE_PREMIUM, 'stripe-tillpremium@example.se']] as const) {
    const cookie = await createVerifiedUser(authRoute, email)
    stripeRequests.length = 0
    const res = await checkout(cookie, { ...VALID_CHECKOUT, planId })
    assert.equal(res.status, 200, planId)
    const session = new URLSearchParams(stripeRequests.find(r => r.url.endsWith('/v1/checkout/sessions'))!.body)
    assert.equal(session.get('line_items[0][price]'), priceId)
    assert.equal(session.get('line_items[0][quantity]'), '1')
    assert.equal(session.get('success_url'), 'http://localhost:3000/?betalning=klar')
    assert.equal(session.get('cancel_url'), 'http://localhost:3000/?betalning=avbruten#pris')
    assert.equal(session.get('automatic_tax[enabled]'), null, 'ingen extra skatteberäkning utan Stripe Tax')
    assert.equal((await plan(email)).planId, 'free', 'Checkout aktiverar ingenting')
  }
})

test('dubbla klick: parallella checkout-anrop skapar högst en session åt gången', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-dubbel@example.se')
  const uid = await userId('stripe-dubbel@example.se')
  await db.query(`INSERT INTO inflight_requests (key, expires_at) VALUES ($1, NOW() + INTERVAL '30 seconds')`, [`checkout:${uid}`])
  const blocked = await checkout(cookie, VALID_CHECKOUT)
  assert.equal(blocked.status, 409)
  assert.match((await blocked.json()).error, /håller redan på att öppnas/)
  await db.query('DELETE FROM inflight_requests WHERE key = $1', [`checkout:${uid}`])
  stripeRequests.length = 0
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
  const create = stripeRequests.find(r => r.url.endsWith('/v1/checkout/sessions'))
  assert.ok(create, 'session skapad')
})

test('avbruten betalning och utgången Checkout aktiverar inget abonnemang', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-avbruten@example.se')
  const uid = await userId('stripe-avbruten@example.se')
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
  await send(event('checkout.session.expired', { id: 'cs_exp', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: `cus_${uid.slice(0, 8)}`, client_reference_id: uid }))
  // Betalningen misslyckades i Checkout: abonnemanget skapas som incomplete och upphör
  await send(event('customer.subscription.created', subscription({ id: 'sub_avb', customer: `cus_${uid.slice(0, 8)}`, userId: uid, status: 'incomplete' })))
  await send(event('customer.subscription.updated', subscription({ id: 'sub_avb', customer: `cus_${uid.slice(0, 8)}`, userId: uid, status: 'incomplete_expired' }), now + 1))
  assert.deepEqual(await plan('stripe-avbruten@example.se'), { planId: 'free', creditsLimit: 30, creditsUsed: 0 })
  // Användaren kan försöka igen efter en upphörd betalning
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
})

test('livehändelser avvisas utanför produktion', async () => {
  const evt = { ...event('invoice.paid', invoice('sub_live', 'cus_live', now + 29 * DAY)), livemode: true }
  const res = await send(evt as ReturnType<typeof event>)
  assert.equal(res.status, 400)
  assert.equal((await db.query('SELECT 1 FROM stripe_events WHERE id = $1', [evt.id])).rows.length, 0)
})

test('betald period utan igenkänt pris ger ingen betalplan; äldre pris-id känns igen efter prisbyte', async () => {
  await createVerifiedUser(authRoute, 'stripe-okantpris@example.se')
  const uid = await userId('stripe-okantpris@example.se')
  await send(event('checkout.session.completed', { id: 'cs_okp', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_okp', subscription: 'sub_okp', client_reference_id: uid }))
  await send(event('customer.subscription.created', subscription({ id: 'sub_okp', customer: 'cus_okp', userId: uid })))
  await send(event('invoice.paid', invoice('sub_okp', 'cus_okp', now + 29 * DAY, [line('price_okant', 89900, now + 29 * DAY)])))
  assert.equal((await plan('stripe-okantpris@example.se')).planId, 'free')

  // Prisbyte: nytt pris först i listan, det gamla känns fortfarande igen för befintliga abonnemang
  process.env.STRIPE_PRICE_PRO = `price_pro_nytt, ${ENV.STRIPE_PRICE_PRO}`
  assert.equal(config.priceIdFor('pro'), 'price_pro_nytt')
  assert.equal(config.planForPrice(ENV.STRIPE_PRICE_PRO), 'pro')
  await send(event('invoice.paid', invoice('sub_okp', 'cus_okp', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PRO, 89900, now + 29 * DAY)])))
  assert.equal((await plan('stripe-okantpris@example.se')).planId, 'pro')
})

test('uppgradering Pro → Premium via kundportalen (som Stripe skickar den): 3 000 krediter och 200 sökningar, förbrukning kvar, inga dubbla tilldelningar', async () => {
  await createVerifiedUser(authRoute, 'stripe-portaluppgradering@example.se')
  const uid = await subscribe('stripe-portaluppgradering@example.se', 'cus_up', 'sub_up')
  for (let i = 0; i < 3; i++) assert.ok((await usage.reserveUsage(uid, 'leadSearch')).ok)
  for (let i = 0; i < 4; i++) assert.ok((await usage.reserveUsage(uid, 'emailGeneration')).ok)
  assert.deepEqual(await plan('stripe-portaluppgradering@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 34 })

  // Stripe (always_invoice): proraterad faktura betalas först, sedan uppdateras abonnemanget – samma sekund
  const prorationLine = (price: string, amount: number) => ({
    amount, period: { start: now, end: now + 29 * DAY },
    parent: { type: 'subscription_item_details', subscription_item_details: { proration: true, subscription: 'sub_up' } },
    pricing: { type: 'price_details', price_details: { price, product: 'prod_test' } },
  })
  const upgradeInvoice = event('invoice.paid', {
    ...invoice('sub_up', 'cus_up', now + 29 * DAY, [prorationLine(ENV.STRIPE_PRICE_PRO, -87591), prorationLine(ENV.STRIPE_PRICE_PREMIUM, 146050)] as never),
    billing_reason: 'subscription_update', amount_paid: 58459,
  }, now + 100)
  const upgraded = event('customer.subscription.updated', subscription({ id: 'sub_up', customer: 'cus_up', price: ENV.STRIPE_PRICE_PREMIUM }), now + 100)

  // Innan betalningen är bekräftad gäller Pro
  assert.equal((await send(upgraded)).body.result, 'processed')
  assert.equal((await plan('stripe-portaluppgradering@example.se')).planId, 'pro')
  assert.equal((await send(upgradeInvoice)).body.result, 'processed')

  const quota = await usage.getUserQuota(uid)
  assert.deepEqual(
    { planId: quota.planId, creditsLimit: quota.creditsLimit, creditsUsed: quota.creditsUsed, leadSearchesLimit: quota.leadSearchesLimit, leadSearchesUsed: quota.leadSearchesUsed },
    { planId: 'pro_max', creditsLimit: 3000, creditsUsed: 34, leadSearchesLimit: 200, leadSearchesUsed: 3 }
  )
  // Samma händelser igen ändrar ingenting
  assert.equal((await send(upgradeInvoice)).body.result, 'duplicate')
  assert.equal((await send(upgraded)).body.result, 'duplicate')
  assert.equal((await usage.getUserQuota(uid)).creditsLimit, 3000)
})

test('synkronisering av missade händelser: samma logik, äldst först, idempotent, aldrig livehändelser', async () => {
  await createVerifiedUser(authRoute, 'stripe-sync@example.se')
  const uid = await subscribe('stripe-sync@example.se', 'cus_sync', 'sub_sync')
  const missed = [
    { ...event('customer.subscription.updated', subscription({ id: 'sub_sync', customer: 'cus_sync', price: ENV.STRIPE_PRICE_PREMIUM }), now + 200) },
    { ...event('invoice.paid', invoice('sub_sync', 'cus_sync', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PREMIUM, 60000, now + 29 * DAY)]), now + 200) },
    { ...event('customer.subscription.updated', subscription({ id: 'sub_sync', customer: 'cus_sync', price: ENV.STRIPE_PRICE_PREMIUM, status: 'canceled' }), now + 300), livemode: true },
  ]
  // Stripes lista kommer nyast först
  const fakeStripe = { events: { list: async function* (params: { types: string[] }) {
    assert.ok(params.types.includes('invoice.paid') && params.types.includes('customer.subscription.updated'))
    for (const e of [...missed].reverse()) yield e
  } } } as never
  const { syncStripeEvents } = load<typeof import('@/lib/billing/sync')>('@/lib/billing/sync')
  assert.deepEqual(await syncStripeEvents(fakeStripe, now), { processed: 2, duplicate: 0, ignored: 0, retry_later: 0 })
  assert.deepEqual(await plan('stripe-sync@example.se'), { planId: 'pro_max', creditsLimit: 3000, creditsUsed: 0 })
  assert.deepEqual(await syncStripeEvents(fakeStripe, now), { processed: 0, duplicate: 2, ignored: 0, retry_later: 0 })
  assert.equal((await db.query<{ s: string }>('SELECT status AS s FROM subscriptions WHERE user_id = $1', [uid])).rows[0].s, 'active', 'livehändelsen tillämpades inte')
})

test('nedgradering Premium → Pro mitt i perioden (kreditfaktura från Stripe): Pro-gränser direkt, använd kvot kvar', async () => {
  await createVerifiedUser(authRoute, 'stripe-nedgradering@example.se')
  const uid = await subscribe('stripe-nedgradering@example.se', 'cus_down', 'sub_down')
  // Först uppgraderad och betald Premium
  await send(event('invoice.paid', invoice('sub_down', 'cus_down', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PREMIUM, 60000, now + 29 * DAY)]), now + 10))
  await send(event('customer.subscription.updated', subscription({ id: 'sub_down', customer: 'cus_down', price: ENV.STRIPE_PRICE_PREMIUM }), now + 10))
  for (let i = 0; i < 3; i++) assert.ok((await usage.reserveUsage(uid, 'leadSearch')).ok)
  for (let i = 0; i < 4; i++) assert.ok((await usage.reserveUsage(uid, 'emailGeneration')).ok)
  assert.equal((await usage.getUserQuota(uid)).creditsLimit, 3000)

  // Stripe (always_invoice): faktura med 0 att betala (kredit), därefter abonnemanget på Pro – samma sekund
  const credit = event('invoice.paid', { ...invoice('sub_down', 'cus_down', now + 29 * DAY, [
    line(ENV.STRIPE_PRICE_PREMIUM, -145862, now + 29 * DAY), line(ENV.STRIPE_PRICE_PRO, 87478, now + 29 * DAY),
  ]), billing_reason: 'subscription_update', amount_due: 0, total: -58384 }, now + 20)
  const downgraded = event('customer.subscription.updated', subscription({ id: 'sub_down', customer: 'cus_down', price: ENV.STRIPE_PRICE_PRO }), now + 20)
  await send(credit)
  await send(downgraded)
  const q = await usage.getUserQuota(uid)
  assert.deepEqual([q.planId, q.creditsLimit, q.creditsUsed, q.leadSearchesLimit, q.leadSearchesUsed], ['pro', 1300, 34, 100, 3])
  // Upprepade händelser ändrar ingenting
  assert.equal((await send(downgraded)).body.result, 'duplicate')
  assert.equal((await usage.getUserQuota(uid)).creditsLimit, 1300)

  // Och upp igen (betald uppgraderingsfaktura): Premium
  await send(event('invoice.paid', invoice('sub_down', 'cus_down', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PRO, -87000, now + 29 * DAY), line(ENV.STRIPE_PRICE_PREMIUM, 145000, now + 29 * DAY)]), now + 30))
  await send(event('customer.subscription.updated', subscription({ id: 'sub_down', customer: 'cus_down', price: ENV.STRIPE_PRICE_PREMIUM }), now + 30))
  const up = await usage.getUserQuota(uid)
  assert.deepEqual([up.planId, up.creditsLimit, up.creditsUsed, up.leadSearchesLimit], ['pro_max', 3000, 34, 200])
})

test('synkronisering via /api/billing/sync: missad nedgradering tillämpas utan webhook, kräver inloggning', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-synkroute@example.se')
  await subscribe('stripe-synkroute@example.se', 'cus_sr', 'sub_sr')
  await send(event('invoice.paid', invoice('sub_sr', 'cus_sr', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PREMIUM, 60000, now + 29 * DAY)]), now + 10))
  await send(event('customer.subscription.updated', subscription({ id: 'sub_sr', customer: 'cus_sr', price: ENV.STRIPE_PRICE_PREMIUM }), now + 10))
  assert.equal((await plan('stripe-synkroute@example.se')).planId, 'pro_max')

  // Nedgraderingen levererades aldrig som webhook – den finns bara i Stripes händelselista
  STRIPE_EVENTS.length = 0
  STRIPE_EVENTS.push(event('customer.subscription.updated', subscription({ id: 'sub_sr', customer: 'cus_sr', price: ENV.STRIPE_PRICE_PRO }), now + 60))
  const sync = load<typeof import('@/app/api/billing/sync/route')>('@/app/api/billing/sync/route').POST
  assert.equal((await sync(request('/api/billing/sync', { method: 'POST' }))).status, 401)
  const res = await sync(request('/api/billing/sync', { method: 'POST', cookie }))
  assert.deepEqual(await res.json(), { synced: true, processed: 1 })
  assert.deepEqual(await plan('stripe-synkroute@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 0 })
  // Igen: inget nytt
  assert.deepEqual(await (await sync(request('/api/billing/sync', { method: 'POST', cookie }))).json(), { synced: true, processed: 0 })
  STRIPE_EVENTS.length = 0
})

test('kundportalen: byte och uppsägning öppnas direkt i Stripe för eget abonnemang, till kontrollerat pris', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-portalflode@example.se')
  await subscribe('stripe-portalflode@example.se', 'cus_pf', 'sub_pf')
  STRIPE_SUBSCRIPTIONS.sub_pf = { id: 'sub_pf', object: 'subscription', customer: 'cus_pf', items: { data: [{ id: 'si_pf', price: { id: ENV.STRIPE_PRICE_PRO } }] } }
  const portal = load<typeof PortalRoute>('@/app/api/billing/portal/route').POST
  const body = async (action: string) => {
    stripeRequests.length = 0
    const res = await portal(request('/api/billing/portal', { body: { action }, cookie }))
    assert.equal(res.status, 200, action)
    return new URLSearchParams(stripeRequests.find(r => r.url.endsWith('/v1/billing_portal/sessions'))!.body)
  }
  const change = await body('change')
  assert.equal(change.get('flow_data[type]'), 'subscription_update_confirm')
  assert.equal(change.get('flow_data[subscription_update_confirm][items][0][price]'), ENV.STRIPE_PRICE_PREMIUM, 'Pro → Premium')
  assert.equal(change.get('flow_data[subscription_update_confirm][items][0][id]'), 'si_pf')
  assert.equal(change.get('flow_data[after_completion][redirect][return_url]'), 'http://localhost:3000/abonnemang?uppdaterad=1')

  STRIPE_SUBSCRIPTIONS.sub_pf = { ...STRIPE_SUBSCRIPTIONS.sub_pf as object, items: { data: [{ id: 'si_pf', price: { id: ENV.STRIPE_PRICE_PREMIUM } }] } }
  assert.equal((await body('change')).get('flow_data[subscription_update_confirm][items][0][price]'), ENV.STRIPE_PRICE_PRO, 'Premium → Pro')
  assert.equal((await body('cancel')).get('flow_data[type]'), 'subscription_cancel')
  assert.equal((await body('manage')).get('flow_data[type]'), null)

  // Ett annat konto kan inte öppna portalen för abonnemanget
  const other = await createVerifiedUser(authRoute, 'stripe-portalannan@example.se')
  assert.equal((await portal(request('/api/billing/portal', { body: { action: 'change' }, cookie: other }))).status, 404)
})

test('kundportalen: planbyte spärras på servern under pågående introduktionsrabatt; uppsägning och betalningsmetod fungerar', async () => {
  process.env.STRIPE_INTRO_COUPON = 'intro_ok'
  const nowSec = Math.floor(Date.now() / 1000)
  const portal = load<typeof PortalRoute>('@/app/api/billing/portal/route').POST
  // Två konton (portalen har en gräns per användare): ett med pågående och ett med utgången/ingen rabatt
  const account = async (name: string) => {
    const cookie = await createVerifiedUser(authRoute, `stripe-${name}@example.se`)
    await subscribe(`stripe-${name}@example.se`, `cus_${name}`, `sub_${name}`)
    const sub = (discounts: unknown[], metadata: Record<string, string> = {}, price = ENV.STRIPE_PRICE_PRO) => {
      STRIPE_SUBSCRIPTIONS[`sub_${name}`] = { id: `sub_${name}`, object: 'subscription', customer: `cus_${name}`, metadata, discounts,
        items: { data: [{ id: `si_${name}`, price: { id: price } }] } }
    }
    const call = async (action: string) => {
      stripeRequests.length = 0
      const res = await portal(request('/api/billing/portal', { body: { action }, cookie }))
      const session = stripeRequests.find(r => r.url.endsWith('/v1/billing_portal/sessions'))
      return { status: res.status, body: await res.json(), flow: session ? new URLSearchParams(session.body).get('flow_data[type]') : undefined }
    }
    return { sub, call }
  }
  const discount = (coupon: string, end: number | null) => ({ id: `di_${coupon}`, object: 'discount', start: nowSec - 5 * DAY, end, source: { type: 'coupon', coupon } })

  // Pågående introduktionsrabatt (hämtas från Stripe med expand): byte nekas i båda riktningar, ingen portalsession
  const a = await account('introa')
  a.sub([discount('intro_ok', nowSec + 50 * DAY)], { introOffer: '1' })
  const blocked = await a.call('change')
  assert.deepEqual([blocked.status, blocked.body.code, blocked.flow], [403, 'intro_plan_change_blocked', undefined])
  assert.match(blocked.body.error, /inte byta plan medan introduktionsrabatten gäller/)
  assert.ok(stripeRequests.some(r => r.url.includes('/v1/subscriptions/sub_introa') && decodeURIComponent(r.url).includes('expand[0]=discounts')))
  a.sub([discount('intro_ok', nowSec + 50 * DAY)], { introOffer: '1' }, ENV.STRIPE_PRICE_PREMIUM)
  assert.equal((await a.call('change')).status, 403, 'Premium → Pro nekas också')
  // Uppsägning fungerar; portalens startsida (där planbyte annars går) ersätts av byte av betalningsmetod
  assert.deepEqual(await a.call('cancel').then(r => [r.status, r.flow]), [200, 'subscription_cancel'])
  assert.deepEqual(await a.call('manage').then(r => [r.status, r.flow]), [200, 'payment_method_update'])
  // Kupongen känns igen även utan metadata, och en oexpanderad rabatt på ett introabonnemang räknas som pågående
  a.sub([discount('intro_ok', nowSec + DAY)])
  assert.equal((await a.call('change')).status, 403)
  a.sub(['di_okand'], { introOffer: '1' })
  assert.equal((await a.call('change')).status, 403)

  // Utgången introduktionsrabatt: vanligt planbyte och vanlig portal
  const b = await account('introb')
  b.sub([discount('intro_ok', nowSec - 60)], { introOffer: '1' })
  assert.deepEqual(await b.call('change').then(r => [r.status, r.flow]), [200, 'subscription_update_confirm'])
  assert.deepEqual(await b.call('manage').then(r => [r.status, r.flow]), [200, null])
  // Ingen rabatt, eller en annan pågående rabatt på ett abonnemang utan introduktionspris: vanligt planbyte
  b.sub([])
  assert.equal((await b.call('change')).status, 200)
  b.sub([discount('annan_kupong', nowSec + 50 * DAY)])
  assert.equal((await b.call('change')).status, 200)
  // Kan abonnemanget inte hämtas från Stripe: portalen öppnas ändå, men bara för betalningsmetod (inget planbyte)
  delete STRIPE_SUBSCRIPTIONS.sub_introb
  assert.deepEqual(await b.call('manage').then(r => [r.status, r.flow]), [200, 'payment_method_update'])
  delete STRIPE_SUBSCRIPTIONS.sub_introa
  delete process.env.STRIPE_INTRO_COUPON
})

test('abonnemangssidans status: planbyteslåset avgörs mot Stripe, inte mot databasens rabattdatum', async () => {
  process.env.STRIPE_INTRO_COUPON = 'intro_ok'
  const nowSec = Math.floor(Date.now() / 1000)
  const cookie = await createVerifiedUser(authRoute, 'intro-status@example.se')
  // Databasen säger att rabatten pågår (introEndsAt i framtiden)
  await subscribeWithIntro('intro-status@example.se', 'cus_ist', 'sub_ist', now - 5 * DAY)
  const sub = (discounts: unknown[]) => {
    STRIPE_SUBSCRIPTIONS.sub_ist = { id: 'sub_ist', object: 'subscription', customer: 'cus_ist', metadata: { introOffer: '1' }, discounts,
      items: { data: [{ id: 'si_ist', price: { id: ENV.STRIPE_PRICE_PRO } }] } }
  }
  const status = async () => (await billingStatus(cookie)).subscription

  sub([{ id: 'di_ist', object: 'discount', start: nowSec - 5 * DAY, end: nowSec + 50 * DAY, source: { type: 'coupon', coupon: 'intro_ok' } }])
  const locked = await status()
  assert.ok(locked.introEndsAt)
  assert.equal(locked.planChangeLocked, true)
  // Stripe har ingen pågående rabatt (t.ex. borttagen eller utgången): planbyte visas trots databasens datum
  sub([])
  assert.equal((await status()).planChangeLocked, false)
  sub([{ id: 'di_ist', object: 'discount', start: nowSec - 70 * DAY, end: nowSec - 60, source: { type: 'coupon', coupon: 'intro_ok' } }])
  assert.equal((await status()).planChangeLocked, false)
  // Stripe kan inte nås: hellre spärrat (servern spärrar då också)
  delete STRIPE_SUBSCRIPTIONS.sub_ist
  assert.equal((await status()).planChangeLocked, true)
  delete process.env.STRIPE_INTRO_COUPON
})

test('uppsägning med cancel_at (som kundportalen gör): uppsagt till periodens slut, återaktivering, periodslut ger Free utan återställda krediter', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-uppsagning@example.se')
  const uid = await subscribe('stripe-uppsagning@example.se', 'cus_cx', 'sub_cx')
  // Använd lite av Free först (engångsperioden) och sedan av Pro
  await db.query(`INSERT INTO usage_counters (user_id, period_start, credits_used, leads_used) VALUES ($1, to_timestamp(0), 10, 1)
                  ON CONFLICT (user_id, period_start) DO UPDATE SET credits_used = 10, leads_used = 1`, [uid])
  assert.ok((await usage.reserveUsage(uid, 'leadSearch')).ok)
  const periodEnd = now + 29 * DAY
  const status = async () => (await (await load<typeof StatusRoute>('@/app/api/billing/status/route').GET(request('/api/billing/status', { cookie }))).json()).subscription

  // Uppsägning: Stripe sätter cancel_at = periodens slut och låter cancel_at_period_end vara false
  const cancel = event('customer.subscription.updated', subscription({ id: 'sub_cx', customer: 'cus_cx', cancel: false, cancelAt: periodEnd }), now + 10)
  assert.equal((await send(cancel)).body.result, 'processed')
  let s = await status()
  assert.equal(s.cancelAtPeriodEnd, true)
  assert.equal(new Date(s.cancelAt).getTime(), periodEnd * 1000)
  // Betalda funktioner och återstående krediter finns kvar till slutdatumet
  assert.deepEqual(await plan('stripe-uppsagning@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 10 })
  assert.equal((await send(cancel)).body.result, 'duplicate')

  // Återaktivering: cancel_at nollställs
  await send(event('customer.subscription.updated', subscription({ id: 'sub_cx', customer: 'cus_cx', cancelAt: null }), now + 20))
  s = await status()
  assert.equal(s.cancelAtPeriodEnd, false)
  assert.equal(s.cancelAt, null)

  // Uppsagd igen och perioden tar slut: Stripe skickar deleted (ingen ny förnyelse)
  await send(event('customer.subscription.updated', subscription({ id: 'sub_cx', customer: 'cus_cx', cancelAt: periodEnd }), now + 30))
  await send(event('customer.subscription.deleted', subscription({ id: 'sub_cx', customer: 'cus_cx', status: 'canceled', cancelAt: periodEnd }), periodEnd))
  // Free enligt befintliga regler: engångsperiodens förbrukning ligger kvar (10 av 30), inget återställs
  assert.deepEqual(await plan('stripe-uppsagning@example.se'), { planId: 'free', creditsLimit: 30, creditsUsed: 10 })
  const q = await usage.getUserQuota(uid)
  assert.equal(q.leadSearchesUsed, 1)
  // En sen, äldre uppdatering (felordning) kan inte återuppliva abonnemanget
  assert.equal((await send(event('customer.subscription.updated', subscription({ id: 'sub_cx', customer: 'cus_cx' }), now + 40))).body.result, 'ignored')
  assert.equal((await plan('stripe-uppsagning@example.se')).planId, 'free')
})

test('uppsägning och återaktivering synkroniseras åt båda hållen även när webhooken missas, utan spärr vid retur från Stripe', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-ateraktivering@example.se')
  const uid = await subscribe('stripe-ateraktivering@example.se', 'cus_re', 'sub_re')
  assert.ok((await usage.reserveUsage(uid, 'leadSearch')).ok)
  const sync = load<typeof import('@/app/api/billing/sync/route')>('@/app/api/billing/sync/route').POST
  const status = async () => (await (await load<typeof StatusRoute>('@/app/api/billing/status/route').GET(request('/api/billing/status', { cookie }))).json()).subscription
  const periodEnd = now + 29 * DAY
  const syncAll = async (times: number) => {
    const codes: number[] = []
    for (let i = 0; i < times; i++) codes.push((await sync(request('/api/billing/sync', { method: 'POST', cookie }))).status)
    return codes
  }

  // Uppsägning finns bara i Stripes händelselista (webhook missad)
  STRIPE_EVENTS.length = 0
  STRIPE_EVENTS.push(event('customer.subscription.updated', subscription({ id: 'sub_re', customer: 'cus_re', cancelAt: periodEnd }), now + 50))
  assert.deepEqual(await syncAll(1), [200])
  assert.equal((await status()).cancelAtPeriodEnd, true)

  // Återaktivering, också missad. Besök + retur från Stripe + kontroller: inga anrop spärras
  STRIPE_EVENTS.push(event('customer.subscription.updated', subscription({ id: 'sub_re', customer: 'cus_re', cancelAt: null }), now + 80))
  assert.deepEqual(await syncAll(6), [200, 200, 200, 200, 200, 200])
  const s = await status()
  assert.equal(s.cancelAtPeriodEnd, false)
  assert.equal(s.cancelAt, null)
  assert.equal(s.status, 'active')
  assert.equal(new Date(s.currentPeriodEnd).getTime(), periodEnd * 1000, 'nästa förnyelsedatum')
  // Kvoten är oförändrad: inget återställs och inget nytt köp skapas
  assert.deepEqual(await plan('stripe-ateraktivering@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 10 })
  // Bara läsanrop mot Stripe (händelselistan och abonnemangets rabatter för planbyteslåset) – inga skapade betalningar,
  // fakturor eller abonnemang
  assert.ok(stripeRequests.length > 0 && stripeRequests.every(r => (r.url.includes('/v1/events') || r.url.includes('/v1/subscriptions/')) && !r.body), 'inga nya betalningar eller abonnemang')
  STRIPE_EVENTS.length = 0
})

test('missad förnyelse äldre än 2 timmar: användarens synkronisering hämtar den, planen och krediterna stämmer', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-missad-fornyelse@example.se')
  // Förra perioden tog slut för 5 timmar sedan; förnyelsens händelser levererades aldrig som webhook
  const renewedAt = now - 5 * 3600
  const uid = await subscribe('stripe-missad-fornyelse@example.se', 'cus_mf', 'sub_mf', renewedAt - 20 * DAY)
  assert.ok((await usage.reserveUsage(uid, 'leadSearch')).ok)
  await db.query(`UPDATE subscriptions SET current_period_start = to_timestamp($2), current_period_end = to_timestamp($3), paid_through = to_timestamp($3) WHERE user_id = $1`,
    [uid, renewedAt - 30 * DAY, renewedAt])
  assert.equal((await plan('stripe-missad-fornyelse@example.se')).planId, 'free', 'utan förnyelsen räknas kontot som Free')
  STRIPE_EVENTS.length = 0
  STRIPE_EVENTS.push(
    event('customer.subscription.updated', subscription({ id: 'sub_mf', customer: 'cus_mf', start: renewedAt, end: renewedAt + 30 * DAY }), renewedAt + 5),
    event('invoice.paid', invoice('sub_mf', 'cus_mf', renewedAt + 30 * DAY, [line(ENV.STRIPE_PRICE_PRO, 89900, renewedAt + 30 * DAY, renewedAt)]), renewedAt + 60),
  )
  const sync = load<typeof import('@/app/api/billing/sync/route')>('@/app/api/billing/sync/route').POST
  assert.deepEqual(await (await sync(request('/api/billing/sync', { method: 'POST', cookie }))).json(), { synced: true, processed: 2 })
  // Ny period: Pro med nya krediter (förbrukningen räknas per period)
  assert.deepEqual(await plan('stripe-missad-fornyelse@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 0 })
  // Igen: ingenting dubbleras
  assert.deepEqual(await (await sync(request('/api/billing/sync', { method: 'POST', cookie }))).json(), { synced: true, processed: 0 })
  STRIPE_EVENTS.length = 0
})

test('synkfönster: 2 timmar normalt, från periodens slut när en förnyelse kan ha missats, högst 30 dagar', () => {
  const { syncWindowStart } = load<typeof import('@/lib/billing/sync')>('@/lib/billing/sync')
  const t = (unix: number) => new Date(unix * 1000)
  assert.equal(syncWindowStart(now, null), now - 7200)
  assert.equal(syncWindowStart(now, { status: 'active', paidThrough: t(now + DAY), periodEnd: t(now + DAY) }), now - 7200)
  assert.equal(syncWindowStart(now, { status: 'active', paidThrough: t(now - 3 * DAY), periodEnd: t(now + DAY) }), now - 4 * DAY)
  assert.equal(syncWindowStart(now, { status: 'past_due', paidThrough: t(now - 90 * DAY), periodEnd: t(now - 90 * DAY) }), now - 30 * DAY)
  assert.equal(syncWindowStart(now, { status: 'canceled', paidThrough: t(now - 3 * DAY), periodEnd: t(now - 3 * DAY) }), now - 7200)
  assert.equal(syncWindowStart(now, { status: 'active', paidThrough: null, periodEnd: null }), now - 7200)
})

test('daglig Stripe-avstämning (cron): kräver CRON_SECRET och tar igen missade händelser för konton som inte loggar in', async () => {
  await createVerifiedUser(authRoute, 'stripe-cron@example.se')
  await subscribe('stripe-cron@example.se', 'cus_cron', 'sub_cron', now - 4 * DAY)
  const cron = load<typeof import('@/app/api/cron/billing-sync/route')>('@/app/api/cron/billing-sync/route').GET
  const call = (auth?: string) => cron(new NextRequest(`${BASE}/api/cron/billing-sync`, auth ? { headers: { authorization: auth } } : {}))
  delete process.env.CRON_SECRET
  assert.equal((await call('Bearer något')).status, 401, 'utan hemlighet nekas allt')
  process.env.CRON_SECRET = 'cron-test-hemlighet'
  try {
    assert.equal((await call()).status, 401)
    assert.equal((await call('Bearer fel')).status, 401)
    // Uppgradering som missades för 3 dygn sedan (utanför användarens 2-timmarsfönster)
    STRIPE_EVENTS.length = 0
    STRIPE_EVENTS.push(
      event('invoice.paid', invoice('sub_cron', 'cus_cron', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PREMIUM, 60000, now + 29 * DAY)]), now - 3 * DAY),
      event('customer.subscription.updated', subscription({ id: 'sub_cron', customer: 'cus_cron', price: ENV.STRIPE_PRICE_PREMIUM }), now - 3 * DAY),
    )
    const res = await call('Bearer cron-test-hemlighet')
    assert.equal(res.status, 200)
    assert.equal((await res.json()).processed, 2)
    assert.equal((await plan('stripe-cron@example.se')).planId, 'pro_max')
    assert.equal((await (await call('Bearer cron-test-hemlighet')).json()).processed, 0, 'idempotent')
    // Bara läsanrop mot Stripe
    assert.ok(stripeRequests.every(r => r.url.includes('/v1/events') && !r.body))
  } finally {
    delete process.env.CRON_SECRET
    STRIPE_EVENTS.length = 0
  }
})

test('respitperiod vid förnyelse: högst 24 timmar, bara aktivt abonnemang med betald föregående period', async () => {
  await createVerifiedUser(authRoute, 'stripe-respit@example.se')
  const uid = await subscribe('stripe-respit@example.se', 'cus_respit', 'sub_respit')
  const HOUR = 3600
  // Ny period som började för `ago` sekunder sedan; föregående period betald till `paidThrough`
  const renewal = async (ago: number, paidThrough: number, status = 'active') => {
    const start = now - ago
    await db.query(
      `UPDATE subscriptions SET status = $2, current_period_start = to_timestamp($3), current_period_end = to_timestamp($4),
         paid_through = to_timestamp($5) WHERE user_id = $1`,
      [uid, status, start, start + 30 * DAY, paidThrough]
    )
    return (await plan('stripe-respit@example.se')).planId
  }
  assert.equal(await renewal(HOUR, now - HOUR), 'pro', 'en timme in i obetald period: fortfarande Pro')
  assert.equal(await renewal(23 * HOUR, now - 23 * HOUR), 'pro')
  assert.equal(await renewal(25 * HOUR, now - 25 * HOUR), 'free', 'efter 24 timmar utan betalning: Free')
  assert.equal(await renewal(HOUR, now - HOUR, 'past_due'), 'free', 'misslyckad betalning (past_due): Free direkt')
  assert.equal(await renewal(HOUR, now - 40 * DAY), 'free', 'föregående period obetald: ingen respit')
})

test('obekräftad förnyelse ger inga nya krediter: respitperioden använder föregående periods kvarvarande krediter', async () => {
  await createVerifiedUser(authRoute, 'stripe-respitkredit@example.se')
  const uid = await subscribe('stripe-respitkredit@example.se', 'cus_rk', 'sub_rk')
  const HOUR = 3600
  // Föregående period (startade now - 1 dygn): 1 290 av 1 300 krediter förbrukade (100 sökningar och 290 mejl)
  for (let i = 0; i < 100; i++) assert.ok((await usage.reserveUsage(uid, 'leadSearch')).ok)
  for (let i = 0; i < 290; i++) assert.ok((await usage.reserveUsage(uid, 'emailGeneration')).ok)
  assert.equal((await plan('stripe-respitkredit@example.se')).creditsUsed, 1290)

  // Ny period har börjat men förnyelsen är inte betald (som Stripe skickar den, före invoice.paid)
  const start = now - HOUR
  const end = start + 30 * DAY
  await db.query(`UPDATE subscriptions SET paid_through = to_timestamp($2) WHERE user_id = $1`, [uid, start])
  await send(event('customer.subscription.updated', subscription({ id: 'sub_rk', customer: 'cus_rk', start, end }), now + 10))
  // Planen gäller, men saldot är föregående periods – inga nya 1 300 krediter
  assert.deepEqual(await plan('stripe-respitkredit@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 1290 })
  for (let i = 0; i < 10; i++) assert.ok((await usage.reserveUsage(uid, 'emailGeneration')).ok, 'sista 10 krediterna kan användas')
  assert.equal((await usage.reserveUsage(uid, 'leadSearch')).ok, false, 'periodens 100 sökningar är förbrukade')
  const denied = await usage.reserveUsage(uid, 'emailGeneration')
  assert.equal(denied.ok, false, 'slut på föregående periods krediter: nekas tills betalningen är bekräftad')

  // Betalningen bekräftas: den nya periodens krediter
  await send(event('invoice.paid', invoice('sub_rk', 'cus_rk', end, [line(ENV.STRIPE_PRICE_PRO, 89900, end, start)]), now + 20))
  assert.deepEqual(await plan('stripe-respitkredit@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 0 })
  // Förbrukningen i respitperioden ligger kvar på föregående period
  const { rows } = await db.query<{ credits_used: number }>(
    'SELECT credits_used FROM usage_counters WHERE user_id = $1 AND period_start < to_timestamp($2)', [uid, start]
  )
  assert.deepEqual(rows.map(r => r.credits_used), [1300])
})

test('respitperiod utan förbrukning föregående period: bara en periods krediter, inga extra efter betalningen', async () => {
  await createVerifiedUser(authRoute, 'stripe-respittom@example.se')
  const uid = await subscribe('stripe-respittom@example.se', 'cus_rt', 'sub_rt')
  const start = now - 3600
  const end = start + 30 * DAY
  await db.query(`UPDATE subscriptions SET paid_through = to_timestamp($2) WHERE user_id = $1`, [uid, start])
  await send(event('customer.subscription.updated', subscription({ id: 'sub_rt', customer: 'cus_rt', start, end }), now + 10))
  assert.ok((await usage.reserveUsage(uid, 'emailGeneration')).ok)
  assert.equal((await plan('stripe-respittom@example.se')).creditsUsed, 1)
  await send(event('invoice.paid', invoice('sub_rt', 'cus_rt', end, [line(ENV.STRIPE_PRICE_PRO, 89900, end, start)]), now + 20))
  assert.deepEqual(await plan('stripe-respittom@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 0 })
})

test('två Checkout-flikar: högst en öppen session per kund – samma val återanvänds, annat val avslutar den gamla', async () => {
  const cookie = await createVerifiedUser(authRoute, 'stripe-tvaflikar@example.se')
  const creates = () => stripeRequests.filter(r => r.url.endsWith('/v1/checkout/sessions')).length
  const open = () => CHECKOUT_SESSIONS.filter(cs => cs.status === 'open')

  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
  assert.equal(creates(), 1)
  // Andra fliken, samma plan: samma session (ingen ny att betala)
  const again = await checkout(cookie, VALID_CHECKOUT)
  assert.equal(again.status, 200)
  assert.equal((await again.json()).url, CHECKOUT_SESSIONS[0].url)
  assert.equal(creates(), 1, 'ingen ny session')
  assert.equal(open().length, 1)

  // Annan plan: den gamla sessionen avslutas innan den nya skapas
  assert.equal((await checkout(cookie, { ...VALID_CHECKOUT, planId: 'pro_max' })).status, 200)
  assert.equal(creates(), 2)
  assert.deepEqual(open().map(cs => cs.metadata.planId), ['pro_max'], 'bara en öppen session')
  assert.equal(CHECKOUT_SESSIONS[0].status, 'expired')

  // Kan den öppna sessionen inte avslutas (t.ex. betalas den just nu) skapas ingen ny
  open()[0].failExpire = true
  const original = console.error
  console.error = () => {}
  try {
    const blocked = await checkout(cookie, VALID_CHECKOUT)
    assert.equal(blocked.status, 503)
  } finally {
    console.error = original
  }
  assert.equal(creates(), 2, 'ingen andra öppen session')
})

test('dubbelt abonnemang för samma konto: tillämpas inte och sparas för manuell åtgärd', async () => {
  await createVerifiedUser(authRoute, 'stripe-dubbelabb@example.se')
  const uid = await subscribe('stripe-dubbelabb@example.se', 'cus_dub', 'sub_dub_1')
  const original = console.error
  console.error = () => {}
  let result
  try {
    result = await send(event('customer.subscription.created', subscription({ id: 'sub_dub_2', customer: 'cus_dub', userId: uid, price: ENV.STRIPE_PRICE_PREMIUM }), now + 30))
  } finally {
    console.error = original
  }
  assert.equal(result.body.result, 'ignored')
  const row = (await db.query<{ stripe_subscription_id: string }>('SELECT stripe_subscription_id FROM subscriptions WHERE user_id = $1', [uid])).rows[0]
  assert.equal(row.stripe_subscription_id, 'sub_dub_1')
  assert.equal((await plan('stripe-dubbelabb@example.se')).planId, 'pro', 'det första abonnemanget gäller')
  const reviews = await db.query<{ type: string }>('SELECT type FROM billing_reviews WHERE user_id = $1', [uid])
  assert.deepEqual(reviews.rows.map(r => r.type), ['duplicate_subscription'])
})

test('synkronisering i liveläge: livehändelser tillämpas bara i produktion med ZOLTRA_STRIPE_LIVE=1', async () => {
  await createVerifiedUser(authRoute, 'stripe-livesync@example.se')
  await subscribe('stripe-livesync@example.se', 'cus_live', 'sub_live')
  const { syncStripeEvents } = load<typeof import('@/lib/billing/sync')>('@/lib/billing/sync')
  const upgrade = () => [
    { ...event('invoice.paid', invoice('sub_live', 'cus_live', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PREMIUM, 60000, now + 29 * DAY)]), now + 100), livemode: true },
    { ...event('customer.subscription.updated', subscription({ id: 'sub_live', customer: 'cus_live', price: ENV.STRIPE_PRICE_PREMIUM }), now + 100), livemode: true },
  ]
  const fakeStripe = (events: unknown[]) => ({ events: { list: async function* () { for (const e of [...events].reverse()) yield e } } }) as never
  const env = process.env as Record<string, string | undefined>
  const originalNodeEnv = env.NODE_ENV

  // Utanför produktion (eller utan ZOLTRA_STRIPE_LIVE=1): livehändelser hoppas över, som i webhooken
  assert.deepEqual(await syncStripeEvents(fakeStripe(upgrade()), now), { processed: 0, duplicate: 0, ignored: 0, retry_later: 0 })
  try {
    env.NODE_ENV = 'production'
    assert.equal((await syncStripeEvents(fakeStripe(upgrade()), now)).processed, 0, 'produktion utan ZOLTRA_STRIPE_LIVE=1')
    assert.equal((await plan('stripe-livesync@example.se')).planId, 'pro')
    // Produktion i liveläge: synkroniseringen och den dagliga avstämningen tillämpar livehändelser
    env.ZOLTRA_STRIPE_LIVE = '1'
    // Vercel Preview (NODE_ENV är production även där): liveläge avvisas alltid
    env.VERCEL_ENV = 'preview'
    assert.equal((await syncStripeEvents(fakeStripe(upgrade()), now)).processed, 0, 'Preview med ZOLTRA_STRIPE_LIVE=1')
    env.VERCEL_ENV = 'production'
    env.ZOLTRA_STRIPE_LIVE_ALLOWLIST = await userId('stripe-livesync@example.se')
    const events = upgrade()
    assert.deepEqual(await syncStripeEvents(fakeStripe(events), now), { processed: 2, duplicate: 0, ignored: 0, retry_later: 0 })
    assert.equal((await plan('stripe-livesync@example.se')).planId, 'pro_max')
    assert.equal((await syncStripeEvents(fakeStripe(events), now)).duplicate, 2, 'idempotent även i liveläge')
  } finally {
    env.NODE_ENV = originalNodeEnv
    delete env.ZOLTRA_STRIPE_LIVE
    delete env.VERCEL_ENV
    delete env.ZOLTRA_STRIPE_LIVE_ALLOWLIST
  }
})

// ─── Introduktionserbjudande ───────────────────────────────────────────────

const billingStatus = async (cookie?: string) =>
  (await load<typeof StatusRoute>('@/app/api/billing/status/route').GET(request('/api/billing/status', { cookie }))).json()
const sessionCreates = () => stripeRequests.filter(r => r.url.endsWith('/v1/checkout/sessions'))
const lastSession = () => new URLSearchParams(sessionCreates().at(-1)!.body)
const claimsFor = async (uid: string) => (await db.query<{ user_id: string; reserved_at: Date; redeemed_at: Date | null }>(
  'SELECT user_id, reserved_at, redeemed_at FROM intro_offer_claims WHERE user_id = $1', [uid])).rows
const text = (html: string) => html.replace(/ /g, ' ')

/** Checkout med introduktionsrabatt slutförd (Zoltras metadata), abonnemang och betald första faktura (719,20 kr). */
async function subscribeWithIntro(email: string, customer: string, subId: string, at = now) {
  const uid = await userId(email)
  const completed = event('checkout.session.completed', {
    id: `cs_${subId}`, object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer, subscription: subId, client_reference_id: uid,
    metadata: { userId: uid, planId: 'pro', customerType: 'foretag', introOffer: '1' },
  }, at)
  await send(completed)
  await send(event('customer.subscription.created', subscription({ id: subId, customer, userId: uid }), at))
  await send(event('invoice.paid', invoice(subId, customer, now + 29 * DAY, [line(ENV.STRIPE_PRICE_PRO, 71920, now + 29 * DAY)]), at))
  return { uid, completed }
}

async function silenced<T>(fn: () => Promise<T>): Promise<T> {
  const original = console.error
  console.error = () => {}
  try { return await fn() } finally { console.error = original }
}

test('introduktionspris: 20 % av ordinarie pris, två kalendermånader från start', () => {
  assert.equal(introPrice(899), 719.2)
  assert.equal(introPrice(1499), 1199.2)
  const end = (iso: string) => introOfferEndsAt(new Date(iso)).toISOString().slice(0, 10)
  assert.equal(end('2026-11-12T10:00:00Z'), '2027-01-12')
  assert.equal(end('2026-12-31T10:00:00Z'), '2027-02-28', 'månadens sista dag när dagen saknas')
  assert.equal(end('2027-12-31T10:00:00Z'), '2028-02-29', 'skottår')
  assert.equal(end('2027-07-31T10:00:00Z'), '2027-09-30')
  assert.equal(end('2027-01-31T10:00:00Z'), '2027-03-31')
})

test('introduktionserbjudande avstängt utan kupong: inget introduktionspris visas och Checkout får ingen rabatt', async () => {
  const cookie = await createVerifiedUser(authRoute, 'intro-av@example.se')
  assert.deepEqual((await billingStatus(cookie)).introOffer, { active: false, eligible: false })
  assert.deepEqual((await billingStatus()).introOffer, { active: false, eligible: false })
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
  assert.equal(lastSession().get('discounts[0][coupon]'), null)
  assert.equal(lastSession().get('metadata[introOffer]'), '0')
  assert.ok(!stripeRequests.some(r => r.url.includes('/v1/coupons/')), 'ingen kupong hämtas')
  assert.equal((await db.query('SELECT 1 FROM intro_offer_claims WHERE user_id = $1', [await userId('intro-av@example.se')])).rows.length, 0)

  // Visningen följer servern
  const off = text(renderToStaticMarkup(Pricing({ available: { pro: true, pro_max: true }, onChoose: () => {} })))
  assert.ok(!off.includes('Nya kunder') && !off.includes('719,20 kr/mån de'))
  const on = text(renderToStaticMarkup(Pricing({ available: { pro: true, pro_max: true }, onChoose: () => {}, introOffer: true })))
  // Priser exklusive moms: introduktionspriset är 20 % av 899 respektive 1 499 kr
  assert.ok(on.includes('Introduktionspris för nya kunder') && on.includes('719,20 kr/mån exkl. moms</strong> de 2 första månaderna'))
  assert.ok(on.includes('Därefter ordinarie pris, 899 kr/mån exkl. moms, automatiskt'))
  assert.ok(on.includes('1 199,20 kr/mån exkl. moms</strong> de 2 första månaderna') && on.includes('Därefter ordinarie pris, 1 499 kr/mån exkl. moms, automatiskt'))
  assert.ok(!on.includes('inkl. moms ·'), 'med erbjudandet visas inte priset inklusive moms i prisrutan')
  assert.ok(on.includes('Alla priser, även introduktionspriset, är exklusive 25 % moms'))
  assert.ok(off.includes('1 123,75 kr/mån inkl. moms'), 'utan erbjudande visas priset inklusive moms under')
  assert.ok(!on.includes('3 första'))
  assert.ok(on.includes('Därefter gäller ordinarie pris automatiskt'))
  const panel = text(renderToStaticMarkup(createElement(CheckoutPanel, { planId: 'pro', intro: true, onClose: () => {} })))
  assert.ok(panel.includes('719,20 kr/mån') && panel.includes('Ordinarie pris exkl. moms därefter'))
  assert.ok(panel.includes('Du betalar 899 kr/mån inklusive moms de 2 första') && panel.includes('Därefter gäller ordinarie pris, 1 123,75 kr/mån inklusive moms, automatiskt'))
  assert.ok(panel.includes('Priserna är exklusive 25 % moms'))
  assert.ok(panel.includes('de 2 första kalendermånaderna från abonnemangsstart') && !panel.includes('3 första'))
  assert.ok(text(renderToStaticMarkup(createElement(CheckoutPanel, { planId: 'pro', onClose: () => {} }))).includes('Att betala per månad'))
  assert.ok(!text(renderToStaticMarkup(createElement(Faq))).includes('introduktionspris'))
  const faq = text(renderToStaticMarkup(Faq({ introOffer: true })))
  assert.ok(faq.includes('Finns det ett introduktionspris?') && faq.includes('De 2 första kalendermånaderna') && !faq.includes('3 första'))
  const terms = text(renderToStaticMarkup(createElement(Abonnemangsvillkor)))
  assert.ok(terms.includes('Introduktionserbjudande') && terms.includes('Pro 719,20 kr/mån exklusive moms (899 kr inklusive 25 % moms) och Premium 1 199,20 kr/mån exklusive moms'))
  assert.ok(terms.includes('Rabattperioden förlängs inte och börjar inte om'))
  assert.ok(terms.includes('under de 2 första kalendermånaderna') && !terms.includes('3 första'))
  assert.ok(on.includes('under de 2 första kalendermånaderna från abonnemangsstart'))
})

test('introduktionserbjudande: nytt konto får kontrollerad kupong i Checkout; inga egna rabattkoder', async () => {
  process.env.STRIPE_INTRO_COUPON = 'intro_ok'
  const cookie = await createVerifiedUser(authRoute, 'intro-ny@example.se')
  const uid = await userId('intro-ny@example.se')
  assert.deepEqual((await billingStatus(cookie)).introOffer, { active: true, eligible: true })
  assert.deepEqual((await billingStatus()).introOffer, { active: true, eligible: true }, 'besökare ser erbjudandet')

  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
  const couponAt = stripeRequests.findIndex(r => r.url.includes('/v1/coupons/intro_ok'))
  const sessionAt = stripeRequests.findIndex(r => r.url.endsWith('/v1/checkout/sessions'))
  assert.ok(couponAt >= 0 && couponAt < sessionAt, 'kupongen kontrolleras före Checkout')
  const session = lastSession()
  assert.equal(session.get('discounts[0][coupon]'), 'intro_ok')
  assert.equal(session.get('metadata[introOffer]'), '1')
  assert.equal(session.get('subscription_data[metadata][introOffer]'), '1')
  assert.equal(session.get('allow_promotion_codes'), null)
  assert.equal(session.get('line_items[0][price]'), ENV.STRIPE_PRICE_PRO, 'ordinarie pris; rabatten ligger i kupongen')
  const [claim] = await claimsFor(uid)
  assert.ok(claim.reserved_at && claim.redeemed_at === null, 'reserverad men inte utnyttjad')

  // Samma val igen: samma rabatterade session; utan betalning gäller Free
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
  assert.equal(sessionCreates().length, 1)
  assert.equal((await plan('intro-ny@example.se')).planId, 'free')
})

test('felaktig eller saknad kupong: ingen rabatterad Checkout startas; konton utan rätt till rabatten påverkas inte', async () => {
  const cookie = await createVerifiedUser(authRoute, 'intro-felkupong@example.se')
  for (const coupon of ['intro_25', 'intro_once', 'intro_3man', 'intro_1man', 'intro_ogiltig', 'intro_belopp', 'intro_produkt', 'intro_saknas']) {
    process.env.STRIPE_INTRO_COUPON = coupon
    stripeRequests.length = 0
    const res = await silenced(() => checkout(cookie, VALID_CHECKOUT))
    assert.equal(res.status, 503, coupon)
    assert.match((await res.json()).error, /introduktionspriset inte kunde bekräftas/)
    assert.equal(sessionCreates().length, 0, `${coupon}: ingen Checkout`)
  }
  assert.equal((await claimsFor(await userId('intro-felkupong@example.se'))).length, 0, 'ingen reservation')

  // Ett konto som redan har betalat får vanlig Checkout utan kupongkontroll
  const paidCookie = await createVerifiedUser(authRoute, 'intro-betalat@example.se')
  const uid = await subscribe('intro-betalat@example.se', 'cus_ib', 'sub_ib')
  await send(event('customer.subscription.deleted', subscription({ id: 'sub_ib', customer: 'cus_ib', userId: uid, status: 'canceled' }), now + 5))
  assert.deepEqual((await billingStatus(paidCookie)).introOffer, { active: true, eligible: false })
  stripeRequests.length = 0
  assert.equal((await checkout(paidCookie, VALID_CHECKOUT)).status, 200)
  assert.equal(lastSession().get('discounts[0][coupon]'), null)
  assert.ok(!stripeRequests.some(r => r.url.includes('/v1/coupons/')))
})

test('webhook: utnyttjad rabatt registreras en gång från köpets tidpunkt; dubbla och försenade händelser startar inte om; krediterna som ordinarie', async () => {
  process.env.STRIPE_INTRO_COUPON = 'intro_ok'
  const cookie = await createVerifiedUser(authRoute, 'intro-webhook@example.se')
  const uid = await userId('intro-webhook@example.se')
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)

  // Försenad leverans: abonnemang och faktura först, Checkout-händelsen (skapad tidigare) sist
  const boughtAt = now - 10 * DAY
  await send(event('customer.subscription.created', subscription({ id: 'sub_iw', customer: `cus_${uid.slice(0, 8)}`, userId: uid }), boughtAt + 1))
  await send(event('invoice.paid', invoice('sub_iw', `cus_${uid.slice(0, 8)}`, now + 29 * DAY, [line(ENV.STRIPE_PRICE_PRO, 71920, now + 29 * DAY)]), boughtAt + 2))
  const completed = event('checkout.session.completed', {
    id: 'cs_iw', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: `cus_${uid.slice(0, 8)}`, subscription: 'sub_iw', client_reference_id: uid,
    metadata: { userId: uid, planId: 'pro', customerType: 'foretag', introOffer: '1' },
  }, boughtAt)
  assert.equal((await send(completed)).body.result, 'processed')
  const redeemed = (await claimsFor(uid))[0].redeemed_at!
  assert.equal(new Date(redeemed).getTime(), boughtAt * 1000)

  // Samma händelse igen, och en senare kopia med nytt id (t.ex. via synkroniseringen): tidpunkten ändras inte
  assert.equal((await send(completed)).body.result, 'duplicate')
  await send(event('checkout.session.completed', { ...completed.data.object }, now))
  assert.equal(new Date((await claimsFor(uid))[0].redeemed_at!).getTime(), boughtAt * 1000)
  assert.equal((await db.query('SELECT 1 FROM intro_offer_claims WHERE user_id = $1', [uid])).rows.length, 1)

  // Krediter och sökgränser som till ordinarie pris
  const quota = await usage.getUserQuota(uid)
  assert.deepEqual({ planId: quota.planId, creditsLimit: quota.creditsLimit, leadSearchesLimit: quota.leadSearchesLimit }, { planId: 'pro', creditsLimit: 1300, leadSearchesLimit: 100 })

  const status = await billingStatus(cookie)
  assert.equal(status.subscription.introEndsAt, introOfferEndsAt(new Date(boughtAt * 1000)).toISOString())
  assert.deepEqual(status.introOffer, { active: true, eligible: false })
})

test('uppgradering under rabattperioden: rabatten fortsätter till samma slutdatum och startar aldrig om', async () => {
  process.env.STRIPE_INTRO_COUPON = 'intro_ok'
  const cookie = await createVerifiedUser(authRoute, 'intro-upp@example.se')
  const { uid } = await subscribeWithIntro('intro-upp@example.se', 'cus_iu', 'sub_iu', now - 5 * DAY)
  const before = (await billingStatus(cookie)).subscription.introEndsAt
  assert.ok(before)

  // Zoltras bytesflöde skickar inga rabatter till Stripe (rabatten ligger kvar på abonnemanget)
  STRIPE_SUBSCRIPTIONS.sub_iu = { id: 'sub_iu', object: 'subscription', customer: 'cus_iu', items: { data: [{ id: 'si_iu', price: { id: ENV.STRIPE_PRICE_PRO } }] } }
  stripeRequests.length = 0
  assert.equal((await load<typeof PortalRoute>('@/app/api/billing/portal/route').POST(request('/api/billing/portal', { body: { action: 'change' }, cookie }))).status, 200)
  const portalBody = stripeRequests.find(r => r.url.endsWith('/v1/billing_portal/sessions'))!.body
  assert.ok(!portalBody.includes('discount') && !portalBody.includes('coupon') && !portalBody.includes('promotion'))

  // Stripe genomför bytet: Premium-krediter när mellanskillnaden är betald, samma rabattslut
  await send(event('customer.subscription.updated', subscription({ id: 'sub_iu', customer: 'cus_iu', price: ENV.STRIPE_PRICE_PREMIUM }), now + 1))
  await send(event('invoice.paid', invoice('sub_iu', 'cus_iu', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PREMIUM, 41600, now + 29 * DAY), line(ENV.STRIPE_PRICE_PRO, -24800, now + 29 * DAY)]), now + 1))
  assert.deepEqual(await plan('intro-upp@example.se'), { planId: 'pro_max', creditsLimit: 3000, creditsUsed: 0 })
  assert.equal((await billingStatus(cookie)).subscription.introEndsAt, before)

  // Uppsägning och nytt köp: ingen ny rabatt
  await send(event('customer.subscription.deleted', subscription({ id: 'sub_iu', customer: 'cus_iu', userId: uid, status: 'canceled', price: ENV.STRIPE_PRICE_PREMIUM }), now + 2))
  stripeRequests.length = 0
  assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
  assert.equal(lastSession().get('discounts[0][coupon]'), null)
})

test('kontoradering: utnyttjad rabatt spärras även för nytt konto med samma adress; outnyttjad reservation tas bort', async () => {
  process.env.STRIPE_INTRO_COUPON = 'intro_ok'
  const del = (cookie: string) => load<typeof DeleteRoute>('@/app/api/account/delete/route').POST(
    request('/api/account/delete', { body: { password: 'säkert-lösenord-123', confirmation: 'RADERA' }, cookie })
  )

  // Utnyttjad rabatt, uppsagt abonnemang, raderat konto
  const first = await createVerifiedUser(authRoute, 'intro.radera@gmail.com')
  const { uid } = await subscribeWithIntro('intro.radera@gmail.com', 'cus_ir', 'sub_ir', now - 40 * DAY)
  await send(event('customer.subscription.deleted', subscription({ id: 'sub_ir', customer: 'cus_ir', userId: uid, status: 'canceled' }), now))
  assert.equal((await del(first)).status, 200)
  const { rows: kept } = await db.query<{ user_id: string; redeemed_at: Date | null }>(`SELECT user_id, redeemed_at FROM intro_offer_claims WHERE user_id = 'raderat-konto'`)
  assert.equal(kept.length, 1)
  assert.ok(kept[0].redeemed_at)

  // Ny registrering med samma (normaliserade) adress: ordinarie pris
  const again = await createVerifiedUser(authRoute, 'introradera+ny@gmail.com')
  assert.deepEqual((await billingStatus(again)).introOffer, { active: true, eligible: false })
  stripeRequests.length = 0
  assert.equal((await checkout(again, VALID_CHECKOUT)).status, 200)
  assert.equal(lastSession().get('discounts[0][coupon]'), null)

  // Bara reserverad (betalningen slutfördes aldrig): reservationen tas bort med kontot och adressen får erbjudandet igen
  const reserved = await createVerifiedUser(authRoute, 'intro-reserverad@example.se')
  assert.equal((await checkout(reserved, VALID_CHECKOUT)).status, 200)
  const reservedUid = await userId('intro-reserverad@example.se')
  assert.equal((await claimsFor(reservedUid)).length, 1)
  assert.equal((await del(reserved)).status, 200)
  assert.equal((await claimsFor(reservedUid)).length, 0)
  const fresh = await createVerifiedUser(authRoute, 'intro-reserverad@example.se')
  assert.deepEqual((await billingStatus(fresh)).introOffer, { active: true, eligible: true })
})

test('två konton med samma adress: reservationen spärrar det andra kontot; en konflikt i webhooken sparas för granskning', async () => {
  process.env.STRIPE_INTRO_COUPON = 'intro_ok'
  const first = await createVerifiedUser(authRoute, 'intro.dubbel@gmail.com')
  assert.equal((await checkout(first, VALID_CHECKOUT)).status, 200)
  assert.equal(lastSession().get('discounts[0][coupon]'), 'intro_ok')

  const second = await createVerifiedUser(authRoute, 'introdubbel@gmail.com')
  assert.deepEqual((await billingStatus(second)).introOffer, { active: true, eligible: false })
  stripeRequests.length = 0
  assert.equal((await checkout(second, VALID_CHECKOUT)).status, 200)
  assert.equal(lastSession().get('discounts[0][coupon]'), null)

  // Skulle det andra kontot ändå slutföra ett rabatterat köp (t.ex. en äldre session) registreras det för manuell åtgärd
  const secondUid = await userId('introdubbel@gmail.com')
  const conflict = event('checkout.session.completed', {
    id: 'cs_idk', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: `cus_${secondUid.slice(0, 8)}`, subscription: 'sub_idk', client_reference_id: secondUid,
    metadata: { userId: secondUid, planId: 'pro', customerType: 'foretag', introOffer: '1' },
  })
  assert.equal((await silenced(() => send(conflict))).body.result, 'processed')
  const { rows } = await db.query<{ type: string }>('SELECT type FROM billing_reviews WHERE stripe_event_id = $1', [conflict.id])
  assert.deepEqual(rows.map(r => r.type), ['intro_offer_conflict'])
  assert.equal((await claimsFor(await userId('intro.dubbel@gmail.com'))).length, 1, 'adressen tillhör fortfarande det första kontot')
  assert.equal((await claimsFor(secondUid)).length, 0)
})

test('kampanjens slut: 1 mars 2027 kl. 00.00 svensk tid; rabatterad Checkout kan inte slutföras efter gränsen', async () => {
  assert.equal(INTRO_OFFER_ENDS_AT.toISOString(), '2027-02-28T23:00:00.000Z')
  process.env.STRIPE_INTRO_COUPON = 'intro_ok'
  const end = INTRO_OFFER_ENDS_AT.getTime()
  const at = (ms: number) => clock.setNowForTests(ms)
  const couponFetched = () => stripeRequests.some(r => r.url.includes('/v1/coupons/'))

  // Två dygn före: rabatt med Stripes standardgiltighet (24 timmar, före gränsen)
  at(end - 2 * DAY * 1000)
  const a = await createVerifiedUser(authRoute, 'intro-slut-a@example.se')
  assert.deepEqual((await billingStatus(a)).introOffer, { active: true, eligible: true })
  assert.equal((await checkout(a, { ...VALID_CHECKOUT, expectIntro: true })).status, 200)
  assert.equal(lastSession().get('discounts[0][coupon]'), 'intro_ok')
  assert.equal(lastSession().get('expires_at'), null)

  // Sista dygnet: sessionen upphör exakt vid gränsen
  at(end - 3 * 3600 * 1000)
  const b = await createVerifiedUser(authRoute, 'intro-slut-b@example.se')
  assert.equal((await checkout(b, { ...VALID_CHECKOUT, expectIntro: true })).status, 200)
  assert.equal(lastSession().get('discounts[0][coupon]'), 'intro_ok')
  assert.equal(lastSession().get('expires_at'), String(end / 1000))

  // Sista tillfället: 32 minuter före (Stripes minimum 30 minuter + marginal)
  at(end - INTRO_CHECKOUT_MIN_MS)
  const c = await createVerifiedUser(authRoute, 'intro-slut-c@example.se')
  assert.deepEqual((await billingStatus(c)).introOffer, { active: true, eligible: true })
  assert.equal((await checkout(c, { ...VALID_CHECKOUT, expectIntro: true })).status, 200)
  assert.equal(lastSession().get('expires_at'), String(end / 1000))
  assert.ok(end / 1000 - (end - INTRO_CHECKOUT_MIN_MS) / 1000 >= 30 * 60, 'minst 30 minuters giltighet')

  // De sista minuterna (30 och 29 minuter kvar): inget erbjudande; kunden får se ordinarie pris innan Checkout öppnas
  for (const left of [INTRO_CHECKOUT_MIN_MS - 1, 30 * 60 * 1000, 29 * 60 * 1000]) {
    at(end - left)
    assert.deepEqual((await billingStatus(c)).introOffer, { active: false, eligible: false }, `${left} ms kvar`)
  }
  const d = await createVerifiedUser(authRoute, 'intro-slut-d@example.se')
  stripeRequests.length = 0
  const changed = await checkout(d, { ...VALID_CHECKOUT, expectIntro: true })
  assert.equal(changed.status, 409)
  const notice = await changed.json()
  assert.equal(notice.code, 'price_changed')
  assert.equal(notice.introOffer, false)
  assert.match(text(notice.error), /Introduktionspriset gäller inte längre\. Priset är ordinarie 899 kr\/mån/)
  assert.equal(sessionCreates().length, 0, 'ingen Checkout innan kunden sett rätt pris')
  assert.ok(!couponFetched())
  assert.equal((await checkout(d, { ...VALID_CHECKOUT, expectIntro: false })).status, 200)
  assert.equal(lastSession().get('discounts[0][coupon]'), null)
  assert.equal(lastSession().get('metadata[introOffer]'), '0')
  assert.equal(lastSession().get('expires_at'), null)

  // B:s öppna rabatterade session avslutas när B fortsätter; den nya är till ordinarie pris
  const bCustomer = `cus_${(await userId('intro-slut-b@example.se')).slice(0, 8)}`
  const bOpen = CHECKOUT_SESSIONS.find(cs => cs.customer === bCustomer && cs.metadata.introOffer === '1')!
  assert.equal((await checkout(b, { ...VALID_CHECKOUT, expectIntro: true })).status, 409)
  assert.equal(bOpen.status, 'open', 'inget ändras innan kunden bekräftat det nya priset')
  assert.equal((await checkout(b, { ...VALID_CHECKOUT, expectIntro: false })).status, 200)
  assert.equal(bOpen.status, 'expired')
  assert.equal(lastSession().get('discounts[0][coupon]'), null)

  // Vid och efter gränsen: vanlig Checkout utan kupong
  for (const t of [end, end + 1, end + 30 * DAY * 1000]) {
    at(t)
    const e = await createVerifiedUser(authRoute, `intro-efter-${t}@example.se`)
    assert.deepEqual((await billingStatus(e)).introOffer, { active: false, eligible: false })
    assert.deepEqual((await billingStatus()).introOffer, { active: false, eligible: false })
    stripeRequests.length = 0
    assert.equal((await checkout(e, VALID_CHECKOUT)).status, 200)
    assert.equal(lastSession().get('discounts[0][coupon]'), null)
    assert.ok(!couponFetched(), 'kupongen hämtas inte efter kampanjens slut')
  }
  // Inga nya reservationer efter gränsen
  assert.equal((await claimsFor(await userId('intro-slut-d@example.se'))).length, 0)
})

test('efter kampanjens slut: befintliga kunder behåller rabatten och slutdatumet, även vid uppgradering; krediter oförändrade', async () => {
  process.env.STRIPE_INTRO_COUPON = 'intro_ok'
  const cookie = await createVerifiedUser(authRoute, 'intro-befintlig@example.se')
  await subscribeWithIntro('intro-befintlig@example.se', 'cus_ibe', 'sub_ibe', now - 5 * DAY)
  const endsAt = (await billingStatus(cookie)).subscription.introEndsAt
  assert.ok(endsAt)

  clock.setNowForTests(INTRO_OFFER_ENDS_AT.getTime() + DAY * 1000)
  const status = await billingStatus(cookie)
  assert.deepEqual(status.introOffer, { active: false, eligible: false })
  assert.equal(status.subscription.introEndsAt, endsAt)
  assert.deepEqual(await plan('intro-befintlig@example.se'), { planId: 'pro', creditsLimit: 1300, creditsUsed: 0 })

  await send(event('customer.subscription.updated', subscription({ id: 'sub_ibe', customer: 'cus_ibe', price: ENV.STRIPE_PRICE_PREMIUM }), now + 1))
  await send(event('invoice.paid', invoice('sub_ibe', 'cus_ibe', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PREMIUM, 41600, now + 29 * DAY), line(ENV.STRIPE_PRICE_PRO, -24800, now + 29 * DAY)]), now + 1))
  assert.deepEqual(await plan('intro-befintlig@example.se'), { planId: 'pro_max', creditsLimit: 3000, creditsUsed: 0 })
  assert.equal((await billingStatus(cookie)).subscription.introEndsAt, endsAt)
})

test('texterna anger kampanjens sista dag', () => {
  const panel = text(renderToStaticMarkup(createElement(CheckoutPanel, { planId: 'pro_max', intro: true, onClose: () => {} })))
  assert.ok(panel.includes('1 199,20 kr/mån') && panel.includes('Erbjudandet gäller köp som slutförs senast 28 februari 2027'))
  const pricing = text(renderToStaticMarkup(Pricing({ available: { pro: true, pro_max: true }, onChoose: () => {}, introOffer: true })))
  assert.ok(pricing.includes('för abonnemang som tecknas senast 28 februari 2027'))
  assert.ok(text(renderToStaticMarkup(Faq({ introOffer: true }))).includes('som tecknar ett abonnemang senast 28 februari 2027'))
  const terms = text(renderToStaticMarkup(createElement(Abonnemangsvillkor)))
  assert.ok(terms.includes('senast den 28 februari 2027 (svensk tid)') && terms.includes('före den 1 mars 2027 kl. 00.00'))
  assert.ok(terms.includes('Under den sista halvtimmen före gränsen kan en ny betalning bara startas till ordinarie pris'))
  assert.ok(terms.includes('behåller det under sina 2 månader'))
  assert.equal(LEGAL_VERSIONS.abonnemangsvillkor, '2026-12-19')
})

// ─── Pilotfas i Stripe Live ────────────────────────────────────────────────

test('pilotfas i liveläge: bara tillåtna användare kan köpa, byta plan och få betalplan; Preview påverkas inte', async () => {
  const okCookie = await createVerifiedUser(authRoute, 'stripe-pilot-ok@example.se')
  const noCookie = await createVerifiedUser(authRoute, 'stripe-pilot-nej@example.se')
  const okId = await subscribe('stripe-pilot-ok@example.se', 'cus_pilot_ok', 'sub_pilot_ok')
  const noId = await subscribe('stripe-pilot-nej@example.se', 'cus_pilot_nej', 'sub_pilot_nej')
  for (const k of ['ok', 'nej']) {
    STRIPE_SUBSCRIPTIONS[`sub_pilot_${k}`] = { id: `sub_pilot_${k}`, object: 'subscription', customer: `cus_pilot_${k}`, items: { data: [{ id: `si_pilot_${k}`, price: { id: ENV.STRIPE_PRICE_PRO } }] } }
  }
  const portal = (cookie: string, action: string) => load<typeof PortalRoute>('@/app/api/billing/portal/route')
    .POST(request('/api/billing/portal', { method: 'POST', cookie, body: { action } }))
  const env = process.env as Record<string, string | undefined>
  const originalNodeEnv = env.NODE_ENV
  const originalKey = env.STRIPE_SECRET_KEY

  // Utanför liveläge (test, lokalt): allowlisten påverkar inget
  env.ZOLTRA_STRIPE_LIVE_ALLOWLIST = okId
  assert.equal(config.stripeUserAllowed(noId), true)
  assert.equal((await plan('stripe-pilot-nej@example.se')).planId, 'pro')
  try {
    env.NODE_ENV = 'production'
    env.ZOLTRA_STRIPE_LIVE = '1'
    // Fel Vercel-miljö: Preview avvisar live-nyckel och liveläge, och allowlisten gäller inte (testköp fungerar)
    for (const vercelEnv of ['preview', 'development', undefined]) {
      env.VERCEL_ENV = vercelEnv
      env.STRIPE_SECRET_KEY = 'sk_live_riktig'
      assert.equal(config.liveModeAllowed(), false, String(vercelEnv))
      assert.equal(config.getStripe(), null, `live-nyckel nekas i ${vercelEnv}`)
      env.STRIPE_SECRET_KEY = originalKey
      assert.equal(config.stripeUserAllowed(noId), true)
      assert.equal((await plan('stripe-pilot-nej@example.se')).planId, 'pro')
    }

    // Vercel Production i liveläge
    env.VERCEL_ENV = 'production'
    assert.equal(config.liveModeAllowed(), true)
    // Nekad användare: ingen Checkout, ingen betalplan (inte heller via webhook-registrerat abonnemang), inget planbyte
    assert.equal((await checkout(noCookie, VALID_CHECKOUT)).status, 403)
    assert.equal((await plan('stripe-pilot-nej@example.se')).planId, 'free')
    assert.deepEqual((await billingStatus(noCookie)).available, { pro: false, pro_max: false })
    assert.equal((await billingStatus()).available.pro, false, 'utloggad')
    assert.equal((await portal(noCookie, 'change')).status, 403)
    assert.equal((await portal(noCookie, 'manage')).status, 403)
    assert.equal((await portal(noCookie, 'cancel')).status, 200, 'uppsägning går alltid')
    // Tillåten användare
    assert.equal((await plan('stripe-pilot-ok@example.se')).planId, 'pro')
    assert.deepEqual((await billingStatus(okCookie)).available, { pro: true, pro_max: true })
    assert.equal((await portal(okCookie, 'change')).status, 200)
    // Tom allowlist: ingen får
    env.ZOLTRA_STRIPE_LIVE_ALLOWLIST = ''
    assert.equal(config.stripeUserAllowed(okId), false)
    assert.equal((await plan('stripe-pilot-ok@example.se')).planId, 'free')
  } finally {
    env.NODE_ENV = originalNodeEnv
    env.STRIPE_SECRET_KEY = originalKey
    delete env.ZOLTRA_STRIPE_LIVE
    delete env.VERCEL_ENV
    delete env.ZOLTRA_STRIPE_LIVE_ALLOWLIST
  }
})

test('pilotfas: live-abonnemang för användare utanför listan granskas en gång, ger inga förmåner och kan sägas upp', async () => {
  await createVerifiedUser(authRoute, 'stripe-pilot-webhook@example.se')
  const uid = await userId('stripe-pilot-webhook@example.se')
  const live = (e: ReturnType<typeof event>) => send({ ...e, livemode: true } as ReturnType<typeof event>)
  const reviews = async () => (await db.query<{ type: string }>(`SELECT type FROM billing_reviews WHERE user_id = $1 AND type = 'live_pilot_not_allowed'`, [uid])).rows.length
  const env = process.env as Record<string, string | undefined>
  const originalNodeEnv = env.NODE_ENV
  try {
    Object.assign(env, { NODE_ENV: 'production', VERCEL_ENV: 'production', ZOLTRA_STRIPE_LIVE: '1', ZOLTRA_STRIPE_LIVE_ALLOWLIST: 'annan-anvandare' })
    await live(event('checkout.session.completed', { id: 'cs_pw', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_pw', subscription: 'sub_pw', client_reference_id: uid }))
    await live(event('customer.subscription.created', subscription({ id: 'sub_pw', customer: 'cus_pw', userId: uid })))
    await live(event('invoice.paid', invoice('sub_pw', 'cus_pw', now + 29 * DAY)))
    assert.equal(await reviews(), 1)
    assert.equal((await plan('stripe-pilot-webhook@example.se')).planId, 'free', 'inga betalda förmåner')
    // Idempotent: samma händelse igen och fler uppdateringar ger ingen ny granskning
    const updated = event('customer.subscription.updated', subscription({ id: 'sub_pw', customer: 'cus_pw', userId: uid }), now + 10)
    await live(updated)
    await live(updated)
    assert.equal(await reviews(), 1)
    // Uppsägning och återbetalning hanteras som vanligt, utan automatisk återbetalning
    await live(event('customer.subscription.deleted', subscription({ id: 'sub_pw', customer: 'cus_pw', userId: uid, status: 'canceled' }), now + 20))
    const row = await db.query<{ status: string }>('SELECT status FROM subscriptions WHERE user_id = $1', [uid])
    assert.equal(row.rows[0].status, 'canceled')
    await live(event('charge.refunded', { id: 'ch_pw', object: 'charge', customer: 'cus_pw', amount_refunded: 89900, currency: 'sek' }, now + 30))
    const types = await db.query<{ type: string }>('SELECT type FROM billing_reviews WHERE user_id = $1 ORDER BY id', [uid])
    assert.deepEqual(types.rows.map(r => r.type), ['live_pilot_not_allowed', 'payment_reversal_unknown'], 'full återbetalning utan koppling: manuell utredning')
    assert.equal(await reviews(), 1)
    assert.ok(!stripeRequests.some(r => r.url.includes('/v1/refunds')))
    // Tillåten användare: ingen granskning
    env.ZOLTRA_STRIPE_LIVE_ALLOWLIST = uid
    await live(event('customer.subscription.updated', subscription({ id: 'sub_pw', customer: 'cus_pw', userId: uid }), now + 40))
    assert.equal(await reviews(), 1)
  } finally {
    env.NODE_ENV = originalNodeEnv
    for (const k of ['VERCEL_ENV', 'ZOLTRA_STRIPE_LIVE', 'ZOLTRA_STRIPE_LIVE_ALLOWLIST']) delete env[k]
  }
})

// ─── Granskningsärenden: spärr, okopplade händelser, aviseringar och administration ───────────────────────

test('arbetsdagar: helger och svenska helgdagar räknas inte', () => {
  const { businessDaysElapsed, isSwedishBusinessDay } = load<typeof import('@/lib/billing/businessDays')>('@/lib/billing/businessDays')
  const at = (s: string) => Date.parse(s)
  assert.equal(businessDaysElapsed(at('2026-12-04T10:00:00+01:00'), at('2026-12-09T10:00:00+01:00')), true, 'fre → ons: mån och tis')
  assert.equal(businessDaysElapsed(at('2026-12-07T10:00:00+01:00'), at('2026-12-09T10:00:00+01:00')), false, 'mån → ons: bara tis')
  assert.equal(businessDaysElapsed(at('2026-12-23T10:00:00+01:00'), at('2026-12-29T10:00:00+01:00')), false, 'jul: bara 28 dec')
  for (const d of ['2027-03-26', '2027-03-29', '2027-05-06', '2027-06-25', '2027-01-06']) assert.equal(isSwedishBusinessDay(d), false, d)
  assert.equal(isSwedishBusinessDay('2027-03-30'), true)
})

test('okopplade händelser registreras en gång; dubbel leverans ger ingen ny rad', async () => {
  await createVerifiedUser(authRoute, 'stripe-okopplad@example.se')
  await subscribe('stripe-okopplad@example.se', 'cus_okopplad', 'sub_okopplad')
  const unlinked = async (id: string) => (await db.query(`SELECT 1 FROM billing_reviews WHERE stripe_event_id = $1 AND type = 'unlinked' AND user_id IS NULL`, [id])).rows.length
  // Checkout för en kund som tillhör ett annat konto
  const cs = event('checkout.session.completed', { id: 'cs_okopplad', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_okopplad', subscription: 'sub_x', client_reference_id: 'annat-konto' })
  await send(cs)
  await send(cs)
  assert.equal(await unlinked(cs.id), 1)
  // Faktura som inte kan kopplas: Stripe försöker igen; efter en timme registreras den (en gång)
  const fresh = event('invoice.paid', invoice('sub_okand', 'cus_okand', now + 29 * DAY))
  assert.equal((await send(fresh)).status, 500)
  assert.equal(await unlinked(fresh.id), 0, 'ny händelse: bara nytt försök')
  const old = event('invoice.paid', invoice('sub_okand', 'cus_okand', now + 29 * DAY), Math.floor(Date.now() / 1000) - 2 * 60 * 60)
  assert.equal((await send(old)).status, 500, 'fortfarande nytt försök från Stripe')
  assert.equal((await send(old)).status, 500)
  assert.equal(await unlinked(old.id), 1)
})

test('aviseringar: administratör och kund en gång, idempotensnyckel, nytt försök efter fel och lease, påminnelse efter 2 arbetsdagar', async () => {
  const { processReviewNotifications } = load<typeof import('@/lib/billing/reviewNotify')>('@/lib/billing/reviewNotify')
  const RESEND_CALLS = sentEmails
  const drain = async (nowMs?: number) => { for (let i = 0; i < 10; i++) { const r = await processReviewNotifications(nowMs); if (!r.admin && !r.customer && !r.escalation) break } }
  try {
    await drain()
    RESEND_CALLS.length = 0
    await createVerifiedUser(authRoute, 'stripe-avisering@example.se')
    const uid = await userId('stripe-avisering@example.se')
    await send(event('checkout.session.completed', { id: 'cs_av', object: 'checkout.session', mode: 'subscription',
      customer_details: { address: { country: 'DE' } }, customer: 'cus_av', subscription: 'sub_av', client_reference_id: uid }))
    const row = async () => (await db.query<{ id: string; admin_sent_at: Date | null; customer_sent_at: Date | null; escalation_sent_at: Date | null; admin_attempts: number | null }>(
      `SELECT id, admin_sent_at, customer_sent_at, escalation_sent_at, admin_attempts FROM billing_reviews WHERE user_id = $1`, [uid])).rows[0]
    await drain()
    const r = await row()
    // Webhooken startar aviseringen efter svaret (waitUntil); en körning till skickar inget nytt
    assert.ok(r.admin_sent_at && r.customer_sent_at)
    const mine = RESEND_CALLS.filter(c => c.key?.startsWith(`zoltra-billing-review-${r.id}-`))
    assert.deepEqual(mine.map(c => [c.to, c.key]).sort(), [
      ['nils@zoltra.se', `zoltra-billing-review-${r.id}-admin`], ['stripe-avisering@example.se', `zoltra-billing-review-${r.id}-customer`]])
    assert.ok(!mine.some(c => /DE|land|Tyskland/.test(c.subject)), 'ingen orsak i ämnesraden')
    await drain()
    assert.equal(RESEND_CALLS.filter(c => c.key?.startsWith(`zoltra-billing-review-${r.id}-`)).length, 2, 'inga dubbletter')

    // Fel hos Resend: reservationen släpps och nästa körning skickar
    await db.query(`UPDATE billing_reviews SET notify = true, admin_sent_at = NULL, admin_claimed_at = NULL WHERE id = $1`, [r.id])
    await drain()
    RESEND_CALLS.length = 0
    await db.query(`UPDATE billing_reviews SET admin_sent_at = NULL, admin_claimed_at = NULL WHERE id = $1`, [r.id])
    emailControl.failNext = true
    await processReviewNotifications()
    let after = await row()
    assert.equal(after.admin_sent_at, null, 'misslyckat utskick markeras aldrig som skickat')
    await processReviewNotifications()
    assert.ok((await row()).admin_sent_at)
    // Serveravbrott: reserverad men aldrig skickad – hoppas över under lease-tiden, skickas därefter
    await db.query(`UPDATE billing_reviews SET admin_sent_at = NULL, admin_claimed_at = now() WHERE id = $1`, [r.id])
    RESEND_CALLS.length = 0
    await processReviewNotifications()
    assert.equal(RESEND_CALLS.length, 0)
    await db.query(`UPDATE billing_reviews SET admin_claimed_at = now() - interval '11 minutes' WHERE id = $1`, [r.id])
    await processReviewNotifications()
    after = await row()
    assert.ok(after.admin_sent_at)
    assert.deepEqual(RESEND_CALLS.map(c => c.key), [`zoltra-billing-review-${r.id}-admin`])

    // Påminnelse efter 2 svenska arbetsdagar, en gång; inte för beslutade ärenden
    await db.query(`UPDATE billing_reviews SET created_at = '2026-12-07T10:00:00+01:00' WHERE id = $1`, [r.id])
    RESEND_CALLS.length = 0
    await drain(Date.parse('2026-12-09T10:00:00+01:00'))
    assert.equal(RESEND_CALLS.filter(c => c.key === `zoltra-billing-review-${r.id}-escalation`).length, 0, 'bara en arbetsdag')
    await drain(Date.parse('2026-12-10T10:00:00+01:00'))
    await drain(Date.parse('2026-12-11T10:00:00+01:00'))
    assert.equal(RESEND_CALLS.filter(c => c.key === `zoltra-billing-review-${r.id}-escalation`).length, 1)
    assert.ok(RESEND_CALLS.every(c => c.to === 'nils@zoltra.se' || !c.key?.endsWith('-escalation')))
    // Historiska rader (notify NULL) aviseras aldrig
    await db.query(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, notify) VALUES ('evt_historisk', 'billing_country', $1, NULL)`, [uid])
    RESEND_CALLS.length = 0
    await drain()
    assert.equal(RESEND_CALLS.length, 0)
  } finally {
    emailControl.failNext = false
  }
})

/** Stripe-svar för verify_stripe: en betald faktura för sub_<k> med en debitering, återbetald, i tvist eller krediterad utanför Stripe */
function stripeRefundMocks(k: string, o: { refunded: number; dispute?: string; outOfBand?: number; paymentIntent?: boolean }) {
  const list = (data: unknown[]) => ({ object: 'list', data, has_more: false, url: '/v1/list' })
  STRIPE_GET[`/v1/invoices?subscription=sub_${k}`] = list([{ id: `in_${k}`, object: 'invoice', amount_paid: 112375 }])
  STRIPE_GET[`/v1/credit_notes?invoice=in_${k}`] = list(o.outOfBand ? [{ id: `cn_${k}`, object: 'credit_note', status: 'issued', out_of_band_amount: o.outOfBand }] : [])
  STRIPE_GET[`/v1/invoice_payments?invoice=in_${k}`] = list([{ id: `inpay_${k}`, object: 'invoice_payment', status: 'paid', amount_paid: 112375,
    payment: o.paymentIntent ? { type: 'payment_intent', payment_intent: `pi_${k}` } : { type: 'charge', charge: `ch_${k}` } }])
  STRIPE_GET[`/v1/payment_intents/pi_${k}`] = { id: `pi_${k}`, object: 'payment_intent', latest_charge: `ch_${k}` }
  STRIPE_GET[`/v1/charges/ch_${k}`] = { id: `ch_${k}`, object: 'charge', amount: 112375, amount_refunded: o.refunded, disputed: Boolean(o.dispute) }
  STRIPE_GET[`/v1/disputes?charge=ch_${k}`] = list(o.dispute ? [{ id: `dp_${k}`, object: 'dispute', status: o.dispute }] : [])
}

test('administration: behörighet, lösenord, beslut, Stripe-verifiering och auditlogg; avvisat köp ger aldrig förmåner', async () => {
  const route = load<typeof import('@/app/api/admin/billing-reviews/route')>('@/app/api/admin/billing-reviews/route')
  const PATH = '/api/admin/billing-reviews'
  const adminCookie = await createVerifiedUser(authRoute, 'stripe-granskare@example.se')
  const adminId = await userId('stripe-granskare@example.se')
  const userCookie = await createVerifiedUser(authRoute, 'stripe-granskad@example.se')
  const uid = await subscribe('stripe-granskad@example.se', 'cus_gr', 'sub_gr')
  const okCookie = await createVerifiedUser(authRoute, 'stripe-godkand@example.se')
  const okId = await subscribe('stripe-godkand@example.se', 'cus_ok', 'sub_ok')
  await db.query(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, notify) VALUES ('evt_gr', 'billing_country', $1, NULL), ('evt_ok', 'billing_country', $2, NULL)`, [uid, okId])
  const id = async (evt: string) => (await db.query<{ id: string }>('SELECT id FROM billing_reviews WHERE stripe_event_id = $1', [evt])).rows[0].id
  const post = (cookie: string, body: Record<string, unknown>) => route.POST(request(PATH, { body: { password: 'säkert-lösenord-123', ...body }, cookie }))
  const audit = async (reviewId: string) => (await db.query<{ action: string; result: string; admin_user_id: string }>(
    'SELECT action, result, admin_user_id FROM billing_review_audit WHERE review_id = $1 ORDER BY id', [reviewId])).rows
  const statusOf = async (cookie: string) => ((await (await load<typeof import('@/app/api/billing/status/route')>('@/app/api/billing/status/route')
    .GET(request('/api/billing/status', { cookie }))).json()) as { subscription: { review: string | null } }).subscription.review

  assert.equal((await plan('stripe-granskad@example.se')).planId, 'free', 'olöst ärende spärrar betald period')
  assert.equal(await statusOf(userCookie), 'pending')
  process.env.ZOLTRA_ADMIN_USER_IDS = adminId
  try {
    // Behörighet och lösenord
    assert.equal((await post(userCookie, { action: 'approve', reviewId: await id('evt_ok') })).status, 403)
    assert.equal((await route.GET(request(PATH, { cookie: userCookie }))).status, 403)
    assert.equal((await post(adminCookie, { action: 'approve', reviewId: await id('evt_ok'), password: 'fel-lösenord' })).status, 403)
    assert.equal((await post(adminCookie, { action: 'radera', reviewId: await id('evt_ok') })).status, 400)
    const list = await (await route.GET(request(PATH, { cookie: adminCookie }))).json() as { reviews: { stripe_event_id: string }[] }
    assert.ok(list.reviews.some(r => r.stripe_event_id === 'evt_gr'))

    // Godkännande: redan betald period gäller direkt
    assert.equal((await post(adminCookie, { action: 'approve', reviewId: await id('evt_ok') })).status, 200)
    assert.equal((await plan('stripe-godkand@example.se')).planId, 'pro')
    assert.equal(await statusOf(okCookie), null)
    assert.equal((await post(adminCookie, { action: 'reject', reviewId: await id('evt_ok') })).status, 409, 'beslut kan inte ändras')
    assert.deepEqual((await audit(await id('evt_ok'))).map(a => [a.action, a.result, a.admin_user_id]), [['approve', 'ok', adminId], ['reject', 'denied', adminId]])

    // Avvisande: spärren gäller, även för framtida betalda perioder
    const gr = await id('evt_gr')
    assert.equal((await post(adminCookie, { action: 'verify_stripe', reviewId: gr })).status, 409, 'bara avvisade ärenden verifieras')
    assert.equal((await post(adminCookie, { action: 'reject', reviewId: gr })).status, 200)
    await send(event('invoice.paid', invoice('sub_gr', 'cus_gr', now + 59 * DAY)))
    assert.equal((await plan('stripe-granskad@example.se')).planId, 'free')
    assert.equal(await statusOf(userCookie), 'rejected')
    // Stripe-verifiering (abonnemanget ur händelsen för en rad utan abonnemangs-id): aktivt abonnemang eller ej
    // återbetald betalning nekas
    STRIPE_GET['/v1/events/evt_gr'] = { id: 'evt_gr', object: 'event', data: { object: { object: 'invoice', customer: 'cus_gr', parent: { subscription_details: { subscription: 'sub_gr' } } } } }
    STRIPE_SUBSCRIPTIONS.sub_gr = { id: 'sub_gr', object: 'subscription', customer: 'cus_gr', status: 'active' }
    stripeRefundMocks('gr', { refunded: 0 })
    let res = await post(adminCookie, { action: 'verify_stripe', reviewId: gr })
    assert.equal(res.status, 409)
    assert.match((await res.json() as { error: string }).error, /inte uppsagt/)
    STRIPE_SUBSCRIPTIONS.sub_gr = { id: 'sub_gr', object: 'subscription', customer: 'cus_gr', status: 'canceled' }
    res = await post(adminCookie, { action: 'verify_stripe', reviewId: gr })
    assert.match((await res.json() as { error: string }).error, /inte helt återbetalda/)
    stripeRefundMocks('gr', { refunded: 112375 })
    assert.equal((await post(adminCookie, { action: 'verify_stripe', reviewId: gr })).status, 200)
    const closed = (await db.query<{ resolved_at: Date | null; decision: string }>('SELECT resolved_at, decision FROM billing_reviews WHERE id = $1', [gr])).rows[0]
    assert.ok(closed.resolved_at && closed.decision === 'rejected')
    assert.equal((await plan('stripe-granskad@example.se')).planId, 'free', 'avvisat köp ger aldrig förmåner, även efter avslut')
    assert.deepEqual((await audit(gr)).map(a => [a.action, a.result]),
      [['verify_stripe', 'denied'], ['reject', 'ok'], ['verify_stripe', 'denied'], ['verify_stripe', 'denied'], ['verify_stripe', 'ok']])
    assert.ok(!stripeRequests.some(r => /\/v1\/refunds|\/v1\/subscriptions\/sub_gr$/.test(r.url) && r.body), 'ingen automatisk återbetalning eller uppsägning')
  } finally {
    delete process.env.ZOLTRA_ADMIN_USER_IDS
    for (const k of Object.keys(STRIPE_GET)) delete STRIPE_GET[k]
  }
})

test('abonnemangsbyte: betald period och plan från ett avslutat abonnemang följer aldrig med; legitim betald period bevaras', async () => {
  await createVerifiedUser(authRoute, 'stripe-byte@example.se')
  const uid = await subscribe('stripe-byte@example.se', 'cus_byte', 'sub_byte1')
  assert.equal((await plan('stripe-byte@example.se')).planId, 'pro', 'betald period gäller')
  // Gamla abonnemanget avslutas direkt (t.ex. återbetalt) – ett nytt köp ger inga förmåner förrän det är betalt
  await send(event('customer.subscription.deleted', subscription({ id: 'sub_byte1', customer: 'cus_byte', userId: uid, status: 'canceled' }), now + 10))
  await send(event('checkout.session.completed', { id: 'cs_byte2', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_byte', subscription: 'sub_byte2', client_reference_id: uid }, now + 20))
  await send(event('customer.subscription.created', subscription({ id: 'sub_byte2', customer: 'cus_byte', userId: uid }), now + 20))
  const row = (await db.query<{ paid_through: Date | null; paid_plan_id: string | null }>('SELECT paid_through, paid_plan_id FROM subscriptions WHERE user_id = $1', [uid])).rows[0]
  assert.deepEqual(row, { paid_through: null, paid_plan_id: null }, 'nollställt vid byte')
  assert.equal((await plan('stripe-byte@example.se')).planId, 'free', 'ingen respit från det gamla abonnemanget')
  await send(event('invoice.paid', invoice('sub_byte2', 'cus_byte', now + 30 * DAY), now + 21))
  assert.equal((await plan('stripe-byte@example.se')).planId, 'pro')
  // Sen händelse för det gamla abonnemanget påverkar inte det nya
  await send(event('invoice.paid', invoice('sub_byte1', 'cus_byte', now + 90 * DAY), now + 22))
  assert.equal(new Date((await db.query<{ p: Date }>('SELECT paid_through AS p FROM subscriptions WHERE user_id = $1', [uid])).rows[0].p).getTime(), (now + 30 * DAY) * 1000)
})

test('granskning per abonnemang: avvisat och verifierat gammalt köp spärrar inte ett nytt korrekt köp; godkännande gäller bara sitt abonnemang', async () => {
  const buy = async (email: string, uid: string, k: string, country: string, at: number) => {
    await send(event('checkout.session.completed', { id: `cs_${k}`, object: 'checkout.session', mode: 'subscription', customer_details: { address: { country } }, customer: `cus_${email.slice(0, 8)}`, subscription: `sub_${k}`, client_reference_id: uid }, at))
    await send(event('customer.subscription.created', subscription({ id: `sub_${k}`, customer: `cus_${email.slice(0, 8)}`, userId: uid }), at))
    await send(event('invoice.paid', { ...invoice(`sub_${k}`, `cus_${email.slice(0, 8)}`, now + 30 * DAY), customer_address: { country } }, at + 1))
  }
  const end = async (email: string, uid: string, k: string, at: number) =>
    send(event('customer.subscription.deleted', subscription({ id: `sub_${k}`, customer: `cus_${email.slice(0, 8)}`, userId: uid, status: 'canceled' }), at))
  const decide = (sub: string, decision: string, verified = false) => db.query(
    `UPDATE billing_reviews SET decision = $2, decided_at = now(), decided_by = 'admin', decision_audit_id = gen_random_uuid()
       ${verified ? ", stripe_verified_at = now(), stripe_verified_by = 'admin', stripe_verified_audit_id = gen_random_uuid()" : ''}
     WHERE stripe_subscription_id = $1`, [sub, decision])
  const subOf = async (uid: string) => (await db.query<{ s: string | null }>(`SELECT stripe_subscription_id AS s FROM billing_reviews WHERE user_id = $1 AND type = 'billing_country' ORDER BY id`, [uid])).rows.map(r => r.s)

  // Avvisat och verifierat gammalt abonnemang: nytt svenskt köp ger Pro
  await createVerifiedUser(authRoute, 'stripe-avv-ok@example.se')
  const a = await userId('stripe-avv-ok@example.se')
  await buy('stripe-avv-ok@example.se', a, 'avv1', 'DE', now)
  assert.deepEqual(await subOf(a), ['sub_avv1'], 'ärendet knyts till abonnemanget')
  assert.equal((await plan('stripe-avv-ok@example.se')).planId, 'free')
  await decide('sub_avv1', 'rejected', true)
  await end('stripe-avv-ok@example.se', a, 'avv1', now + 10)
  await buy('stripe-avv-ok@example.se', a, 'avv2', 'SE', now + 20)
  assert.equal((await plan('stripe-avv-ok@example.se')).planId, 'pro')

  // Avvisat men inte verifierat: nytt köp spärras fortfarande
  await createVerifiedUser(authRoute, 'stripe-avv-nej@example.se')
  const b = await userId('stripe-avv-nej@example.se')
  await buy('stripe-avv-nej@example.se', b, 'avn1', 'DE', now)
  await decide('sub_avn1', 'rejected')
  await end('stripe-avv-nej@example.se', b, 'avn1', now + 10)
  await buy('stripe-avv-nej@example.se', b, 'avn2', 'SE', now + 20)
  assert.equal((await plan('stripe-avv-nej@example.se')).planId, 'free')

  // Godkännande gäller bara sitt abonnemang: nytt köp med avvikande land får ett eget ärende och spärras
  await createVerifiedUser(authRoute, 'stripe-godk-sub@example.se')
  const c = await userId('stripe-godk-sub@example.se')
  await buy('stripe-godk-sub@example.se', c, 'gs1', 'NO', now)
  await decide('sub_gs1', 'approved')
  assert.equal((await plan('stripe-godk-sub@example.se')).planId, 'pro')
  await end('stripe-godk-sub@example.se', c, 'gs1', now + 10)
  await buy('stripe-godk-sub@example.se', c, 'gs2', 'NO', now + 20)
  assert.deepEqual(await subOf(c), ['sub_gs1', 'sub_gs2'])
  assert.equal((await plan('stripe-godk-sub@example.se')).planId, 'free')

  // Äldre rad utan abonnemangs-id: avvisad och verifierad spärrar fortfarande hela kontot (restriktivt)
  await createVerifiedUser(authRoute, 'stripe-legacy@example.se')
  const d = await subscribe('stripe-legacy@example.se', 'cus_legacy', 'sub_legacy')
  await db.query(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, notify, decision, decided_at, decided_by, decision_audit_id, stripe_verified_at, stripe_verified_by, stripe_verified_audit_id)
    VALUES ('evt_legacy', 'billing_country', $1, NULL, 'rejected', now(), 'admin', gen_random_uuid(), now(), 'admin', gen_random_uuid())`, [d])
  assert.equal((await plan('stripe-legacy@example.se')).planId, 'free')
})

test('verify_stripe: tvister, krediteringar utanför Stripe och betalning via PaymentIntent kontrolleras individuellt', async () => {
  const { stripeRefundProblem } = load<typeof import('@/lib/billing/reviews')>('@/lib/billing/reviews')
  const stripe = config.getStripe()!
  const review = { id: '1', type: 'billing_country', user_id: null, stripe_event_id: 'evt_vs', stripe_subscription_id: 'sub_vs', decision: 'rejected', stripe_verified_at: null }
  STRIPE_SUBSCRIPTIONS.sub_vs = { id: 'sub_vs', object: 'subscription', customer: 'cus_vs', status: 'canceled' }
  try {
    stripeRefundMocks('vs', { refunded: 0, dispute: 'needs_response' })
    assert.match(String(await stripeRefundProblem(stripe, db as never, review)), /tvist är inte avgjord/)
    stripeRefundMocks('vs', { refunded: 0, dispute: 'won' })
    assert.match(String(await stripeRefundProblem(stripe, db as never, review)), /inte helt återbetalda/, 'vunnen tvist: pengarna har inte gått tillbaka')
    stripeRefundMocks('vs', { refunded: 0, dispute: 'lost' })
    assert.equal(await stripeRefundProblem(stripe, db as never, review), null, 'förlorad tvist: pengarna har gått tillbaka')
    stripeRefundMocks('vs', { refunded: 112375, outOfBand: 112375 })
    assert.match(String(await stripeRefundProblem(stripe, db as never, review)), /utanför Stripe/)
    stripeRefundMocks('vs', { refunded: 50000, paymentIntent: true })
    assert.match(String(await stripeRefundProblem(stripe, db as never, review)), /inte helt återbetalda/, 'delvis återbetald')
    stripeRefundMocks('vs', { refunded: 112375, paymentIntent: true })
    assert.equal(await stripeRefundProblem(stripe, db as never, review), null)
    assert.match(String(await stripeRefundProblem(stripe, db as never, { ...review, stripe_subscription_id: null, stripe_event_id: 'evt_saknas' })), /kunde inte fastställas/)
    assert.ok(!stripeRequests.some(r => r.body && /\/v1\/(refunds|subscriptions|credit_notes)/.test(r.url)), 'bara läsning i Stripe')
  } finally {
    for (const k of Object.keys(STRIPE_GET)) delete STRIPE_GET[k]
  }
})

test('misslyckade mejl syns i administrationen och kan skickas igen med retry_notify (auditlogg)', async () => {
  const route = load<typeof import('@/app/api/admin/billing-reviews/route')>('@/app/api/admin/billing-reviews/route')
  const { processReviewNotifications } = load<typeof import('@/lib/billing/reviewNotify')>('@/lib/billing/reviewNotify')
  const adminCookie = await createVerifiedUser(authRoute, 'stripe-retry-admin@example.se')
  const adminId = await userId('stripe-retry-admin@example.se')
  await db.query(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, admin_attempts) VALUES ('evt_retry', 'unlinked', NULL, 8)`)
  const id = (await db.query<{ id: string }>(`SELECT id FROM billing_reviews WHERE stripe_event_id = 'evt_retry'`)).rows[0].id
  await processReviewNotifications()
  assert.equal((await db.query(`SELECT 1 FROM billing_reviews WHERE id = $1 AND admin_sent_at IS NULL`, [id])).rows.length, 1, 'ger upp efter maximalt antal försök')
  process.env.ZOLTRA_ADMIN_USER_IDS = adminId
  try {
    const list = await (await route.GET(request('/api/admin/billing-reviews', { cookie: adminCookie }))).json() as { reviews: { id: string; failed_notifications: string[] }[] }
    assert.deepEqual(list.reviews.find(r => String(r.id) === String(id))?.failed_notifications, ['admin'])
    const res = await route.POST(request('/api/admin/billing-reviews', { body: { action: 'retry_notify', reviewId: id, password: 'säkert-lösenord-123' }, cookie: adminCookie }))
    assert.equal(res.status, 200)
    await processReviewNotifications()
    assert.equal((await db.query(`SELECT 1 FROM billing_reviews WHERE id = $1 AND admin_sent_at IS NOT NULL`, [id])).rows.length, 1)
    assert.equal((await route.POST(request('/api/admin/billing-reviews', { body: { action: 'retry_notify', reviewId: id, password: 'säkert-lösenord-123' }, cookie: adminCookie }))).status, 409, 'inget att försöka igen')
    const audit = (await db.query<{ action: string; result: string }>('SELECT action, result FROM billing_review_audit WHERE review_id = $1 ORDER BY id', [id])).rows
    assert.deepEqual(audit.map(a => [a.action, a.result]), [['retry_notify', 'ok'], ['retry_notify', 'denied']])
  } finally {
    delete process.env.ZOLTRA_ADMIN_USER_IDS
  }
})

test('återbetalningar och tvister: delvis, full, öppen, vunnen och förlorad tvist, tidigare abonnemang, okopplade händelser och administration', async () => {
  const route = load<typeof import('@/app/api/admin/billing-reviews/route')>('@/app/api/admin/billing-reviews/route')
  const { processReviewNotifications } = load<typeof import('@/lib/billing/reviewNotify')>('@/lib/billing/reviewNotify')
  const drain = async (nowMs?: number) => { for (let i = 0; i < 10; i++) { const r = await processReviewNotifications(nowMs); if (!r.admin && !r.customer && !r.escalation) break } }
  const list = (data: unknown[]) => ({ object: 'list', data, has_more: false, url: '/v1/list' })
  /** Debitering ch_<k> betalad via PaymentIntent pi_<k> för fakturan in_<k> på abonnemanget <sub> */
  const mapCharge = (k: string, customer: string, sub: string) => {
    STRIPE_GET[`=pi_${k}&`] = list([{ id: `inpay_${k}`, object: 'invoice_payment', invoice: `in_${k}`, status: 'paid' }])
    STRIPE_GET[`/v1/invoices/in_${k}`] = { id: `in_${k}`, object: 'invoice', customer, parent: { subscription_details: { subscription: sub } } }
  }
  const charge = (k: string, customer: string, refunded: number, extra: Record<string, unknown> = {}) =>
    ({ id: `ch_${k}`, object: 'charge', amount: 112375, amount_refunded: refunded, currency: 'sek', customer, payment_intent: `pi_${k}`, ...extra })
  const types = async (uid: string) => (await db.query<{ type: string; notify: boolean | null; stripe_subscription_id: string | null }>(
    'SELECT type, notify, stripe_subscription_id FROM billing_reviews WHERE user_id = $1 ORDER BY id', [uid])).rows
  const statusOf = async (cookie: string) => ((await (await load<typeof import('@/app/api/billing/status/route')>('@/app/api/billing/status/route')
    .GET(request('/api/billing/status', { cookie }))).json()) as { subscription: { review: string | null } }).subscription.review
  const adminCookie = await createVerifiedUser(authRoute, 'stripe-rv-admin@example.se')
  const adminId = await userId('stripe-rv-admin@example.se')
  const cookie = await createVerifiedUser(authRoute, 'stripe-rv@example.se')
  const uid = await subscribe('stripe-rv@example.se', 'cus_rv', 'sub_rv')
  STRIPE_SUBSCRIPTIONS.sub_rv = { id: 'sub_rv', object: 'subscription', customer: 'cus_rv', status: 'active' }
  mapCharge('rv', 'cus_rv', 'sub_rv')
  await drain()
  sentEmails.length = 0
  try {
    // Delvis återbetalning: bara historik, inga Stripe-uppslag, förmånerna kvar
    const lookups = () => stripeRequests.filter(r => /invoice_payments|\/v1\/invoices\/in_/.test(r.url)).length
    const before = lookups()
    await send(event('charge.refunded', charge('rv', 'cus_rv', 5000)))
    assert.equal(lookups(), before, 'inga Stripe-anrop för delvis återbetalning')
    assert.deepEqual((await types(uid)).map(r => [r.type, r.notify]), [['charge.refunded', false]])
    assert.equal((await plan('stripe-rv@example.se')).planId, 'pro')
    // Full återbetalning på aktuellt abonnemang: spärr (payment_reversed), även vid dubbel leverans
    const full = event('charge.refunded', charge('rv', 'cus_rv', 112375))
    await send(full)
    await send(full)
    // Fler händelser för samma betalning (tvist) ger ingen ny spärr eller motstridigt ärende
    STRIPE_GET['/v1/charges/ch_rv'] = charge('rv', 'cus_rv', 112375)
    await send(event('charge.dispute.created', { id: 'dp_rv', object: 'dispute', charge: 'ch_rv', amount: 112375, currency: 'sek', status: 'needs_response' }))
    assert.deepEqual((await types(uid)).map(r => [r.type, r.stripe_subscription_id]),
      [['charge.refunded', null], ['payment_reversed', 'sub_rv'], ['charge.dispute.created', 'sub_rv']])
    assert.equal((await plan('stripe-rv@example.se')).planId, 'free', 'full återbetalning ger inga förmåner')
    assert.equal(await statusOf(cookie), 'paused')
    await drain()
    const reversedId = (await db.query<{ id: string }>(`SELECT id FROM billing_reviews WHERE user_id = $1 AND type = 'payment_reversed'`, [uid])).rows[0].id
    // Unika idempotensnycklar: Resend skickar samma nyckel en gång. (PGlite i testerna delar en session mellan
    // anslutningar, så bakgrundsaviseringen kan hamna i webhookens transaktion; mot PostgreSQL görs ett försök.)
    const keys = Array.from(new Set(sentEmails.filter(m => m.key?.startsWith(`zoltra-billing-review-${reversedId}-`)).map(m => `${m.to} ${m.key}`)))
    assert.deepEqual(keys, [`nils@zoltra.se zoltra-billing-review-${reversedId}-admin`], 'administratören aviseras, inte kunden')

    process.env.ZOLTRA_ADMIN_USER_IDS = adminId
    const post = (action: string, reviewId: string) => route.POST(request('/api/admin/billing-reviews', { body: { action, reviewId, password: 'säkert-lösenord-123' }, cookie: adminCookie }))
    // Godkännande kräver kontrollerad grund i Stripe
    stripeRefundMocks('rv', { refunded: 112375 })
    let res = await post('approve', reversedId)
    assert.equal(res.status, 409)
    assert.match((await res.json() as { error: string }).error, /helt återbetald/)
    stripeRefundMocks('rv', { refunded: 0, dispute: 'needs_response' })
    assert.match((await (await post('approve', reversedId)).json() as { error: string }).error, /tvist är inte avgjord/)
    stripeRefundMocks('rv', { refunded: 0, dispute: 'lost' })
    assert.match((await (await post('approve', reversedId)).json() as { error: string }).error, /helt återbetald eller förlorad i tvist/)
    assert.equal((await plan('stripe-rv@example.se')).planId, 'free', 'nekat godkännande ger inga förmåner')
    stripeRefundMocks('rv', { refunded: 0, dispute: 'won' })
    assert.equal((await post('approve', reversedId)).status, 200, 'vunnen tvist: godkännande med grund')
    assert.equal((await plan('stripe-rv@example.se')).planId, 'pro')
    const audit = (await db.query<{ action: string; result: string }>('SELECT action, result FROM billing_review_audit WHERE review_id = $1 ORDER BY id', [reversedId])).rows
    assert.deepEqual(audit.map(a => a.result), ['denied', 'denied', 'denied', 'ok'])
    // Ny förlorad tvist efter godkännandet: ny spärr
    STRIPE_GET['/v1/charges/ch_rv'] = charge('rv', 'cus_rv', 0, { disputed: true })
    await send(event('charge.dispute.closed', { id: 'dp_rv', object: 'dispute', charge: 'ch_rv', amount: 112375, currency: 'sek', status: 'lost' }))
    assert.equal((await plan('stripe-rv@example.se')).planId, 'free')
    // Vunnen tvist: bara historik, inga Stripe-uppslag
    const beforeWon = lookups()
    await send(event('charge.dispute.closed', { id: 'dp_rv2', object: 'dispute', charge: 'ch_rv', amount: 112375, currency: 'sek', status: 'won' }))
    assert.equal(lookups(), beforeWon)
    assert.equal((await types(uid)).filter(r => r.type === 'payment_reversed').length, 2)

    // Tidigare abonnemang: full återbetalning efter byte loggas utan att spärra det nya
    await createVerifiedUser(authRoute, 'stripe-rv-byte@example.se')
    const other = await subscribe('stripe-rv-byte@example.se', 'cus_rvb', 'sub_rvb1')
    await send(event('customer.subscription.deleted', subscription({ id: 'sub_rvb1', customer: 'cus_rvb', userId: other, status: 'canceled' }), now + 10))
    await send(event('checkout.session.completed', { id: 'cs_rvb2', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_rvb', subscription: 'sub_rvb2', client_reference_id: other }, now + 20))
    await send(event('customer.subscription.created', subscription({ id: 'sub_rvb2', customer: 'cus_rvb', userId: other }), now + 20))
    await send(event('invoice.paid', invoice('sub_rvb2', 'cus_rvb', now + 30 * DAY), now + 21))
    mapCharge('bx', 'cus_rvb', 'sub_rvb1')
    await send(event('charge.refunded', charge('bx', 'cus_rvb', 112375)))
    assert.deepEqual((await types(other)).map(r => [r.type, r.stripe_subscription_id]), [['charge.refunded', 'sub_rvb1']])
    assert.equal((await plan('stripe-rv-byte@example.se')).planId, 'pro', 'tidigare abonnemang spärrar inte det nya')

    // Okopplad: full återbetalning utan PaymentIntent – manuell utredning, ingen spärr
    await send(event('charge.refunded', charge('zz', 'cus_rvb', 112375, { payment_intent: null })))
    assert.deepEqual((await types(other)).map(r => r.type).slice(-1), ['payment_reversal_unknown'])
    assert.equal((await plan('stripe-rv-byte@example.se')).planId, 'pro')
    // Stripe svarar inte: nytt försök; efter en timme registreras händelsen för manuell utredning
    const fresh = event('charge.dispute.created', { id: 'dp_x', object: 'dispute', charge: 'ch_saknas', amount: 112375, currency: 'sek' })
    assert.equal((await send(fresh)).status, 500)
    const old = event('charge.dispute.created', { id: 'dp_x', object: 'dispute', charge: 'ch_saknas', amount: 112375, currency: 'sek' }, Math.floor(Date.now() / 1000) - 7200)
    assert.equal((await send(old)).status, 200)
    const unknown = (await db.query<{ id: string; user_id: string | null }>(`SELECT id, user_id FROM billing_reviews WHERE stripe_event_id = $1`, [old.id])).rows[0]
    assert.equal(unknown.user_id, null)
    // Administration: okopplade kan kvitteras men inte avvisas; informationshändelser kan inte beslutas
    assert.equal((await post('reject', unknown.id)).status, 409)
    assert.equal((await post('approve', unknown.id)).status, 200)
    const infoId = (await db.query<{ id: string }>(`SELECT id FROM billing_reviews WHERE user_id = $1 AND type = 'charge.refunded' ORDER BY id LIMIT 1`, [uid])).rows[0].id
    for (const action of ['approve', 'reject', 'retry_notify']) assert.equal((await post(action, infoId)).status, 409, action)
    const listed = await (await route.GET(request('/api/admin/billing-reviews', { cookie: adminCookie }))).json() as { reviews: { id: string; category: string }[]; history: { id: string }[] }
    assert.ok(listed.history.some(h => String(h.id) === String(infoId)) && !listed.reviews.some(r => String(r.id) === String(infoId)))
    // Äldre informationsrad med notify = true ger aldrig påminnelser
    await db.query(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, created_at) VALUES ('evt_gammal_tvist', 'charge.dispute.created', $1, '2026-11-02')`, [uid])
    sentEmails.length = 0
    await drain(Date.parse('2026-12-20T10:00:00+01:00'))
    const legacyId = (await db.query<{ id: string }>(`SELECT id FROM billing_reviews WHERE stripe_event_id = 'evt_gammal_tvist'`)).rows[0].id
    assert.ok(!sentEmails.some(m => m.key?.startsWith(`zoltra-billing-review-${legacyId}-`)))
    assert.ok(!stripeRequests.some(r => r.body && /\/v1\/(refunds|subscriptions)/.test(r.url)), 'ingen automatisk återbetalning eller uppsägning')
  } finally {
    delete process.env.ZOLTRA_ADMIN_USER_IDS
    for (const k of Object.keys(STRIPE_GET)) delete STRIPE_GET[k]
  }
})

test('payment_reversed: en äldre helt återbetald faktura kan inte godkännas för att en senare faktura är betald', async () => {
  const { reversalApprovalProblem } = load<typeof import('@/lib/billing/reviews')>('@/lib/billing/reviews')
  const stripe = config.getStripe()!
  const list = (data: unknown[]) => ({ object: 'list', data, has_more: false, url: '/v1/list' })
  const pay = (k: string, amount: number, refunded: number) => {
    STRIPE_GET[`/v1/credit_notes?invoice=in_${k}&`] = list([])
    STRIPE_GET[`/v1/invoice_payments?invoice=in_${k}&`] = list([{ id: `inpay_${k}`, object: 'invoice_payment', status: 'paid', amount_paid: amount, payment: { type: 'charge', charge: `ch_${k}` } }])
    STRIPE_GET[`/v1/charges/ch_${k}`] = { id: `ch_${k}`, object: 'charge', amount, amount_refunded: refunded, disputed: false }
  }
  STRIPE_SUBSCRIPTIONS.sub_aldre = { id: 'sub_aldre', object: 'subscription', customer: 'cus_aldre', status: 'active' }
  STRIPE_GET['/v1/invoices?subscription=sub_aldre'] = list([
    { id: 'in_ny1', object: 'invoice', amount_paid: 112375, created: now + 30 * DAY },
    { id: 'in_gm1', object: 'invoice', amount_paid: 112375, created: now },
  ])
  STRIPE_GET['/v1/events/evt_aldre'] = { id: 'evt_aldre', object: 'event', data: { object: { id: 'ch_gm1', object: 'charge' } } }
  const review = { id: '1', type: 'payment_reversed', user_id: null, stripe_event_id: 'evt_aldre', stripe_subscription_id: 'sub_aldre', decision: null, stripe_verified_at: null }
  try {
    // Äldre faktura helt återbetald, senare faktura betald: nekas
    pay('gm1', 112375, 112375)
    pay('ny1', 112375, 0)
    assert.match(String(await reversalApprovalProblem(stripe, db as never, review)), /helt återbetald eller förlorad i tvist/)
    // Delvis återbetalning av den äldre: godkännande har grund (ärendets debitering finns på abonnemanget)
    pay('gm1', 112375, 5000)
    assert.equal(await reversalApprovalProblem(stripe, db as never, review), null)
    // Ärendets debitering finns inte bland abonnemangets betalningar: nekas
    STRIPE_GET['/v1/events/evt_aldre'] = { id: 'evt_aldre', object: 'event', data: { object: { id: 'dp_annan', object: 'dispute', charge: 'ch_annan' } } }
    assert.match(String(await reversalApprovalProblem(stripe, db as never, review)), /finns inte bland abonnemangets betalningar/)
  } finally {
    for (const k of Object.keys(STRIPE_GET)) delete STRIPE_GET[k]
  }
})

test('tidiga tvister: före checkout.session.completed, fel ordning, upprepad leverans och tidsgräns utan förlust', async () => {
  const list = (data: unknown[]) => ({ object: 'list', data, has_more: false, url: '/v1/list' })
  /** Debitering ch_<k> (PaymentIntent pi_<k>) betalade fakturan in_<k> på abonnemanget <sub> för kunden <customer> */
  const mapCharge = (k: string, customer: string, sub: string) => {
    STRIPE_GET[`/v1/charges/ch_${k}`] = { id: `ch_${k}`, object: 'charge', amount: 112375, amount_refunded: 0, currency: 'sek', customer, payment_intent: `pi_${k}` }
    STRIPE_GET[`=pi_${k}&`] = list([{ id: `inpay_${k}`, object: 'invoice_payment', invoice: `in_${k}`, status: 'paid' }])
    STRIPE_GET[`/v1/invoices/in_${k}`] = { id: `in_${k}`, object: 'invoice', customer, parent: { subscription_details: { subscription: sub } } }
  }
  const dispute = (k: string, at = now) => event('charge.dispute.created', { id: `dp_${k}`, object: 'dispute', charge: `ch_${k}`, amount: 112375, currency: 'sek', status: 'needs_response' }, at)
  const reviews = async (uid: string) => (await db.query<{ type: string; stripe_subscription_id: string | null; stripe_event_id: string }>(
    'SELECT type, stripe_subscription_id, stripe_event_id FROM billing_reviews WHERE user_id = $1 ORDER BY id', [uid])).rows
  try {
    // 1. Tvisten kommer före checkout.session.completed: spärr direkt (kunden verifierad i Stripe, inget tidigare abonnemang)
    const cookie = await createVerifiedUser(authRoute, 'stripe-tidig@example.se')
    const uid = await userId('stripe-tidig@example.se')
    assert.equal((await checkout(cookie, VALID_CHECKOUT)).status, 200)
    const customer = (await db.query<{ c: string }>('SELECT stripe_customer_id AS c FROM subscriptions WHERE user_id = $1', [uid])).rows[0].c
    mapCharge('ea1', customer, 'sub_ea1')
    const early = dispute('ea1')
    assert.equal((await send(early)).status, 200)
    assert.deepEqual((await reviews(uid)).map(r => [r.type, r.stripe_subscription_id]), [['payment_reversed', 'sub_ea1']])
    // Därefter kopplas och betalas abonnemanget – i fel ordning och med upprepningar – utan att spärren släpper
    await send(event('invoice.paid', invoice('sub_ea1', customer, now + 30 * DAY), now + 1))
    await send(event('customer.subscription.created', subscription({ id: 'sub_ea1', customer, userId: uid }), now + 2))
    const completed = event('checkout.session.completed', { id: 'cs_ea1', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer, subscription: 'sub_ea1', client_reference_id: uid }, now + 3)
    await send(completed)
    await send(completed)
    assert.equal((await send(early)).status, 200, 'upprepad leverans är idempotent')
    assert.equal((await reviews(uid)).length, 1)
    assert.equal((await plan('stripe-tidig@example.se')).planId, 'free', 'tidig tvist spärrar förmånerna')

    // 2. Nytt köp efter ett avslutat abonnemang: tvisten kommer innan det nya abonnemanget kopplats – nytt försök
    await createVerifiedUser(authRoute, 'stripe-omkop@example.se')
    const re = await subscribe('stripe-omkop@example.se', 'cus_rp', 'sub_rp1')
    await send(event('customer.subscription.deleted', subscription({ id: 'sub_rp1', customer: 'cus_rp', userId: re, status: 'canceled' }), now + 10))
    mapCharge('rp2', 'cus_rp', 'sub_rp2')
    const pending = dispute('rp2', now + 20)
    assert.equal((await send(pending)).status, 500, 'okänt om aktuellt eller tidigare: Stripe försöker igen')
    assert.equal((await send(pending)).status, 500)
    assert.deepEqual(await reviews(re), [], 'ingen historik och ingen spärr av fel abonnemang')
    await send(event('checkout.session.completed', { id: 'cs_rp2', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_rp', subscription: 'sub_rp2', client_reference_id: re }, now + 21))
    await send(event('customer.subscription.created', subscription({ id: 'sub_rp2', customer: 'cus_rp', userId: re }), now + 21))
    await send(event('invoice.paid', invoice('sub_rp2', 'cus_rp', now + 30 * DAY), now + 22))
    assert.equal((await send(pending)).status, 200, 'tillämpas när kopplingen finns')
    assert.equal((await send(pending)).status, 200)
    assert.deepEqual((await reviews(re)).map(r => [r.type, r.stripe_subscription_id]), [['payment_reversed', 'sub_rp2']])
    assert.equal((await plan('stripe-omkop@example.se')).planId, 'free')

    // 3. Efter tidsgränsen: synligt och aviserat ärende, men händelsen tillämpas ändå fullt ut när kopplingen finns
    await createVerifiedUser(authRoute, 'stripe-sen@example.se')
    const late = await subscribe('stripe-sen@example.se', 'cus_tm', 'sub_tm1')
    await send(event('customer.subscription.deleted', subscription({ id: 'sub_tm1', customer: 'cus_tm', userId: late, status: 'canceled' }), now + 10))
    mapCharge('tm3', 'cus_tm', 'sub_tm3')
    const old = dispute('tm3', Math.floor(Date.now() / 1000) - 2 * 60 * 60)
    assert.equal((await send(old)).status, 500)
    assert.equal((await send(old)).status, 500)
    assert.deepEqual((await reviews(late)).map(r => [r.type, r.stripe_event_id, r.stripe_subscription_id]), [['payment_reversal_unknown', `${old.id}:pending`, null]],
      'ett synligt ärende, inget spärrat abonnemang')
    assert.equal((await db.query<{ notify: boolean }>('SELECT notify FROM billing_reviews WHERE stripe_event_id = $1', [`${old.id}:pending`])).rows[0].notify, true)
    await send(event('checkout.session.completed', { id: 'cs_tm3', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_tm', subscription: 'sub_tm3', client_reference_id: late }, now + 21))
    await send(event('customer.subscription.created', subscription({ id: 'sub_tm3', customer: 'cus_tm', userId: late }), now + 21))
    assert.equal((await send(old)).status, 200)
    assert.deepEqual((await reviews(late)).map(r => r.type), ['payment_reversal_unknown', 'payment_reversed'])
    assert.equal((await plan('stripe-sen@example.se')).planId, 'free')
    // Andra kunders abonnemang påverkas aldrig
    // 4. Nytt köp efter avslutat abonnemang, levande i Stripe: spärr direkt – invoice.paid före kopplingen och före
    //    ett omförsök ger inget fönster med förmåner
    await createVerifiedUser(authRoute, 'stripe-levande@example.se')
    const live = await subscribe('stripe-levande@example.se', 'cus_lv', 'sub_lv1')
    await send(event('customer.subscription.deleted', subscription({ id: 'sub_lv1', customer: 'cus_lv', userId: live, status: 'canceled' }), now + 10))
    mapCharge('lv2', 'cus_lv', 'sub_lv2')
    STRIPE_SUBSCRIPTIONS.sub_lv2 = { id: 'sub_lv2', object: 'subscription', customer: 'cus_lv', status: 'active' }
    const liveDispute = dispute('lv2', now + 20)
    assert.equal((await send(liveDispute)).status, 200, 'inget omförsök behövs')
    assert.deepEqual((await reviews(live)).map(r => [r.type, r.stripe_subscription_id]), [['payment_reversed', 'sub_lv2']])
    await send(event('invoice.paid', invoice('sub_lv2', 'cus_lv', now + 30 * DAY), now + 21))
    assert.equal((await plan('stripe-levande@example.se')).planId, 'free', 'invoice.paid före kopplingen ger inga förmåner')
    await send(event('checkout.session.completed', { id: 'cs_lv2', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_lv', subscription: 'sub_lv2', client_reference_id: live }, now + 22))
    await send(event('customer.subscription.created', subscription({ id: 'sub_lv2', customer: 'cus_lv', userId: live }), now + 22))
    await send(event('invoice.paid', invoice('sub_lv2', 'cus_lv', now + 30 * DAY), now + 23))
    assert.equal((await plan('stripe-levande@example.se')).planId, 'free', 'invoice.paid efter kopplingen ger inga förmåner')
    assert.equal((await send(liveDispute)).status, 200)
    await send(event('charge.dispute.created', { id: 'dp_lv2', object: 'dispute', charge: 'ch_lv2', amount: 112375, currency: 'sek' }, now + 24))
    assert.equal((await reviews(live)).filter(r => r.type === 'payment_reversed').length, 1, 'idempotent, ingen dubbel spärr')

    // 5. Tidigare abonnemang som är avslutat i Stripe (konto utan aktivt abonnemang): bara historik, ingen permanent spärr
    await createVerifiedUser(authRoute, 'stripe-gammalt@example.se')
    const oldUser = await subscribe('stripe-gammalt@example.se', 'cus_od', 'sub_od1')
    await send(event('customer.subscription.deleted', subscription({ id: 'sub_od1', customer: 'cus_od', userId: oldUser, status: 'canceled' }), now + 10))
    await send(event('checkout.session.completed', { id: 'cs_od2', object: 'checkout.session', mode: 'subscription', customer_details: SWEDISH_BUYER, customer: 'cus_od', subscription: 'sub_od2', client_reference_id: oldUser }, now + 20))
    await send(event('customer.subscription.deleted', subscription({ id: 'sub_od2', customer: 'cus_od', userId: oldUser, status: 'canceled' }), now + 30))
    mapCharge('od1', 'cus_od', 'sub_od1')
    STRIPE_SUBSCRIPTIONS.sub_od1 = { id: 'sub_od1', object: 'subscription', customer: 'cus_od', status: 'canceled' }
    assert.equal((await send(dispute('od1', now + 40))).status, 200)
    assert.deepEqual((await reviews(oldUser)).map(r => [r.type, r.stripe_subscription_id]), [['charge.dispute.created', 'sub_od1']])

    assert.equal((await reviews(re)).length, 1, 'ingen ny spärr för en annan kund')
    assert.equal((await reviews(uid)).length, 1)
  } finally {
    for (const k of Object.keys(STRIPE_GET)) delete STRIPE_GET[k]
  }
})
