import { fetchCalls, mockFetch, resetFetchCalls } from './setup'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { BASE, request, startTestDatabase, load, createVerifiedUser, type TestDb } from './helpers'
import Pricing from '@/components/Pricing'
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
}
let db: TestDb
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let webhook: typeof WebhookRoute.POST
let usage: typeof Usage
let config: typeof Config
const stripeRequests: { url: string; body: string }[] = []
let eventCounter = 0
// Objekt som Stripe-API:t returnerar i testerna (abonnemang att hämta, händelser att synkronisera)
const STRIPE_SUBSCRIPTIONS: Record<string, unknown> = {}
const STRIPE_EVENTS: unknown[] = []
// Checkout-sessioner i den mockade Stripe-kontot (skapade, listade och avslutade)
type MockSession = { id: string; status: string; customer: string | null; metadata: Record<string, string | null>; url: string; failExpire?: boolean }
const CHECKOUT_SESSIONS: MockSession[] = []
// Prisobjekt i Stripe, uppsatta som i testkontot: 899 / 1 499 kr inklusive moms
const PRICES: Record<string, { unit_amount: number; tax_behavior: string }> = {
  price_pro_test: { unit_amount: 89900, tax_behavior: 'inclusive' },
  price_premium_test: { unit_amount: 149900, tax_behavior: 'inclusive' },
  price_pro_moms_tva_ganger: { unit_amount: 112375, tax_behavior: 'inclusive' }, // 25 % pålagt en gång till – fel
  price_pro_exklusive_utan_skatt: { unit_amount: 71920, tax_behavior: 'exclusive' }, // ingen moms skulle läggas på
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
})
after(async () => {
  for (const key of Object.keys(ENV)) delete process.env[key]
  mockFetch(null)
  await stopDb()
})
beforeEach(() => {
  Object.assign(process.env, ENV)
  resetFetchCalls()
  stripeRequests.length = 0
  CHECKOUT_SESSIONS.length = 0
  mockFetch(async (url, init) => {
    if (!url.startsWith('https://api.stripe.com/')) return undefined
    const body = String(init?.body ?? '')
    stripeRequests.push({ url, body })
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
    if (url.endsWith('/v1/customers')) return json({ id: `cus_${new URLSearchParams(body).get('metadata[userId]')?.slice(0, 8)}`, object: 'customer' })
    if (url.endsWith('/v1/checkout/sessions')) {
      const p = new URLSearchParams(body)
      const session = { id: `cs_test_${stripeRequests.length}`, object: 'checkout.session', status: 'open', customer: p.get('customer'),
        metadata: { planId: p.get('metadata[planId]'), customerType: p.get('metadata[customerType]') }, url: 'https://checkout.stripe.com/c/pay/cs_test' }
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
    const subMatch = url.match(/\/v1\/subscriptions\/([^/?]+)$/)?.[1]
    if (subMatch && STRIPE_SUBSCRIPTIONS[subMatch]) return json(STRIPE_SUBSCRIPTIONS[subMatch])
    if (url.includes('/v1/events')) {
      // Som Stripe: bara händelser från och med created[gte], nyast först
      const since = Number(new URL(url).searchParams.get('created[gte]') ?? 0)
      const data = (STRIPE_EVENTS as { created: number }[]).filter(e => e.created >= since).reverse()
      return json({ object: 'list', data, has_more: false, url: '/v1/events' })
    }
    const price = url.match(/\/v1\/prices\/([^/?]+)/)?.[1]
    if (price && PRICES[price]) return json({ id: price, object: 'price', active: true, currency: 'sek', type: 'recurring', recurring: { interval: 'month', interval_count: 1 }, ...PRICES[price] })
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

const invoice = (subId: string, customer: string, end: number, lines = [line(ENV.STRIPE_PRICE_PRO, 89900, end)]) => ({
  id: `in_${++eventCounter}`, object: 'invoice', customer,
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
  await send(event('checkout.session.completed', { id: `cs_${subId}`, object: 'checkout.session', mode: 'subscription', customer, subscription: subId, client_reference_id: uid }, at))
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
  await send(event('checkout.session.completed', { id: 'cs_pro', object: 'checkout.session', mode: 'subscription', customer: 'cus_pro', subscription: 'sub_pro', client_reference_id: uid }))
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

test('kontoisolering: en Stripe-kund kopplas aldrig om till ett annat konto', async () => {
  await createVerifiedUser(authRoute, 'stripe-agare@example.se')
  await createVerifiedUser(authRoute, 'stripe-annan@example.se')
  await subscribe('stripe-agare@example.se', 'cus_iso', 'sub_iso')
  const other = await userId('stripe-annan@example.se')

  // Checkout för en annan användare med samma kund ignoreras
  assert.equal((await send(event('checkout.session.completed', { id: 'cs_iso2', object: 'checkout.session', mode: 'subscription', customer: 'cus_iso', subscription: 'sub_iso2', client_reference_id: other }))).body.result, 'ignored')
  // Metadata med fel användare ändrar inte ägaren: kunden avgör
  await send(event('customer.subscription.updated', subscription({ id: 'sub_iso', customer: 'cus_iso', userId: other, price: ENV.STRIPE_PRICE_PREMIUM }), now + 1))
  await send(event('invoice.paid', invoice('sub_iso', 'cus_iso', now + 29 * DAY, [line(ENV.STRIPE_PRICE_PREMIUM, 60000, now + 29 * DAY)])))
  assert.equal((await plan('stripe-agare@example.se')).planId, 'pro_max')
  assert.equal((await plan('stripe-annan@example.se')).planId, 'free')
  assert.equal((await db.query('SELECT 1 FROM subscriptions WHERE user_id = $1 AND stripe_customer_id IS NOT NULL', [other])).rows.length, 0)
})

test('återbetalning och tvist sparas för granskning utan automatisk ändring av plan eller krediter', async () => {
  await createVerifiedUser(authRoute, 'stripe-retur@example.se')
  const uid = await subscribe('stripe-retur@example.se', 'cus_ret', 'sub_ret')
  await send(event('charge.refunded', { id: 'ch_1', object: 'charge', customer: 'cus_ret', amount_refunded: 112375, currency: 'sek' }))
  await send(event('charge.dispute.created', { id: 'dp_1', object: 'dispute', customer: 'cus_ret', amount: 112375, currency: 'sek' }))
  const { rows } = await db.query<{ type: string; user_id: string; amount: number }>('SELECT type, user_id, amount FROM billing_reviews WHERE user_id = $1 ORDER BY id', [uid])
  assert.deepEqual(rows.map(r => r.type), ['charge.refunded', 'charge.dispute.created'])
  assert.equal(rows[0].amount, 112375)
  assert.equal((await plan('stripe-retur@example.se')).planId, 'pro')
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

test('kassan säljer bara om Stripe-priset motsvarar Zoltras prislista (899 / 1 499 kr inkl. moms)', async () => {
  const { priceMismatch } = config
  const price = (unit_amount: number, tax_behavior: string, extra = {}) =>
    ({ active: true, currency: 'sek', type: 'recurring', recurring: { interval: 'month', interval_count: 1 }, unit_amount, tax_behavior, ...extra }) as never
  assert.equal(priceMismatch('pro', price(89900, 'inclusive')), null)
  assert.equal(priceMismatch('pro_max', price(149900, 'inclusive')), null)
  // Momsen får inte läggas på två gånger
  assert.match(priceMismatch('pro', price(112375, 'inclusive'))!, /belopp eller moms stämmer inte/)
  assert.match(priceMismatch('pro', price(89900, 'exclusive'))!, /belopp eller moms/)
  // Exklusive moms (719,20 kr) godtas bara när Stripe Tax lägger på momsen
  assert.match(priceMismatch('pro', price(71920, 'exclusive'))!, /Stripe Tax är inte aktiverat/)
  process.env.STRIPE_AUTOMATIC_TAX = '1'
  assert.equal(priceMismatch('pro', price(71920, 'exclusive')), null)
  assert.equal(priceMismatch('pro_max', price(119920, 'exclusive')), null)
  delete process.env.STRIPE_AUTOMATIC_TAX
  assert.match(priceMismatch('pro', price(89900, 'unspecified'))!, /belopp eller moms/)
  assert.match(priceMismatch('pro', price(89900, 'inclusive', { currency: 'eur' }))!, /SEK/)
  assert.match(priceMismatch('pro', price(89900, 'inclusive', { recurring: { interval: 'year', interval_count: 1 } }))!, /månadsvis/)
  assert.match(priceMismatch('pro', price(89900, 'inclusive', { active: false }))!, /inaktivt/)

  const cookie = await createVerifiedUser(authRoute, 'stripe-pris@example.se')
  for (const wrongPrice of ['price_pro_moms_tva_ganger', 'price_pro_exklusive_utan_skatt']) {
    process.env.STRIPE_PRICE_PRO = wrongPrice
    const wrong = await checkout(cookie, VALID_CHECKOUT)
    assert.equal(wrong.status, 503)
    assert.match((await wrong.json()).error, /priset inte kunde bekräftas/)
  }
  assert.ok(!stripeRequests.some(r => r.url.endsWith('/v1/checkout/sessions')), 'ingen Checkout med fel pris')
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
  await send(event('checkout.session.expired', { id: 'cs_exp', object: 'checkout.session', mode: 'subscription', customer: `cus_${uid.slice(0, 8)}`, client_reference_id: uid }))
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
  await send(event('checkout.session.completed', { id: 'cs_okp', object: 'checkout.session', mode: 'subscription', customer: 'cus_okp', subscription: 'sub_okp', client_reference_id: uid }))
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
  // Bara läsanrop mot Stripe (händelselistan) – inga skapade betalningar, fakturor eller abonnemang
  assert.ok(stripeRequests.length > 0 && stripeRequests.every(r => r.url.includes('/v1/events') && !r.body), 'inga nya betalningar eller abonnemang')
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
    const events = upgrade()
    assert.deepEqual(await syncStripeEvents(fakeStripe(events), now), { processed: 2, duplicate: 0, ignored: 0, retry_later: 0 })
    assert.equal((await plan('stripe-livesync@example.se')).planId, 'pro_max')
    assert.equal((await syncStripeEvents(fakeStripe(events), now)).duplicate, 2, 'idempotent även i liveläge')
  } finally {
    env.NODE_ENV = originalNodeEnv
    delete env.ZOLTRA_STRIPE_LIVE
  }
})
