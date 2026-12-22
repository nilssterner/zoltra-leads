import './setup'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'crypto'
import { request, startTestDatabase, load, createVerifiedUser, cookiesFrom, type TestDb } from './helpers'
import { LEGAL_VERSIONS } from '@/lib/legal'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as ExportRoute from '@/app/api/account/export/route'
import type * as DeleteRoute from '@/app/api/account/delete/route'
import type * as LeadsRoute from '@/app/api/leads/route'
import type * as ProfileRoute from '@/app/api/profile/route'
import type * as HistoryRoute from '@/app/api/history/route'
import type * as Usage from '@/lib/usage'

// Export av egna uppgifter och radering av konto, med återautentisering och isolering mellan två konton.

const PASSWORD = 'säkert-lösenord-123'
let db: TestDb
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let exportRoute: typeof ExportRoute
let deleteRoute: typeof DeleteRoute
let anna: string
let bertil: string

const ids: Record<string, string> = {}
const idOf = async (email: string) => (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0]?.id

before(async () => {
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  authRoute = load('@/app/api/auth/[...all]/route')
  exportRoute = load('@/app/api/account/export/route')
  deleteRoute = load('@/app/api/account/delete/route')
  anna = await createVerifiedUser(authRoute, 'konto-anna@example.se', PASSWORD)
  bertil = await createVerifiedUser(authRoute, 'konto-bertil@example.se', PASSWORD)
  ids.anna = await idOf('konto-anna@example.se')
  ids.bertil = await idOf('konto-bertil@example.se')

  // Data för båda kontona
  const leads = load<typeof LeadsRoute>('@/app/api/leads/route')
  const profile = load<typeof ProfileRoute>('@/app/api/profile/route')
  for (const [cookie, name] of [[anna, 'Anna AB'], [bertil, 'Bertil AB']]) {
    await leads.POST(request('/api/leads', { body: { name: `Lead för ${name}`, email: `kund@${name.split(' ')[0].toLowerCase()}.example` }, cookie }))
    await profile.PUT(request('/api/profile', { method: 'PUT', body: { companyName: name, companyDescription: 'Kaffe', targetAudience: 'kaféer' }, cookie }))
  }
  await load<typeof Usage>('@/lib/usage').reserveUsage(ids.anna, 'emailGeneration')
})
after(() => stopDb())

const exportAs = (cookie: string, password?: string) =>
  exportRoute.POST(request('/api/account/export', { body: { password }, cookie }))

test('villkorsversioner sparas vid registrering', async () => {
  const { rows } = await db.query<{ document: string; version: string }>(
    'SELECT document, version FROM terms_acceptances WHERE user_id = $1 ORDER BY document', [ids.anna]
  )
  assert.deepEqual(rows.map(r => ({ ...r })), [
    { document: 'integritet', version: LEGAL_VERSIONS.integritet },
    { document: 'villkor', version: LEGAL_VERSIONS.villkor },
  ])
})

test('export kräver inloggning och rätt lösenord', async () => {
  assert.equal((await exportRoute.POST(request('/api/account/export', { body: { password: PASSWORD } }))).status, 401)
  assert.equal((await exportAs(anna)).status, 403)
  assert.equal((await exportAs(anna, 'fel-lösenord')).status, 403)
})

test('export innehåller bara egna uppgifter och inga säkerhetsuppgifter', async () => {
  const res = await exportAs(anna, PASSWORD)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-disposition') ?? '', /attachment; filename="zoltra-export-\d{4}-\d{2}-\d{2}\.json"/)
  const raw = await res.text()
  const data = JSON.parse(raw)
  assert.equal(data.account.email, 'konto-anna@example.se')
  assert.equal(data.companyProfile.company_name, 'Anna AB')
  assert.deepEqual(data.savedLeads.map((l: { name: string }) => l.name), ['Lead för Anna AB'])
  assert.equal(data.usage[0].credits_used, 1)
  assert.equal(data.acceptedTerms.length, 2)
  assert.ok(data.sessions.length >= 1)
  assert.ok(!raw.includes('Bertil'), 'inga uppgifter från andra konton')
  for (const secret of ['password', 'token', 'access_token', 'refresh_token', 'scrypt']) {
    assert.ok(!new RegExp(`"${secret}"`).test(raw), `ingen ${secret}`)
  }
})

test('export av betalning och granskning: egna ärenden, beslut och åtgärder utan administratörens id; tomma värden; isolering', async () => {
  const cecilia = await createVerifiedUser(authRoute, 'konto-cecilia@example.se', PASSWORD)
  const david = await createVerifiedUser(authRoute, 'konto-david@example.se', PASSWORD)
  const c = await idOf('konto-cecilia@example.se')
  const d = await idOf('konto-david@example.se')
  // Utan betalning eller ärenden: tomma listor och inga Stripe-id
  const empty = await (await exportAs(david, PASSWORD)).json() as Record<string, unknown>
  assert.deepEqual(empty.billingReviews, [])
  assert.deepEqual(empty.billingReviewActions, [])
  const emptySub = empty.subscription as Record<string, unknown> | null
  assert.ok(!emptySub || (emptySub.stripe_customer_id === null && emptySub.paid_through === null))

  await db.query(`INSERT INTO subscriptions (user_id, plan_id, status, stripe_customer_id, stripe_subscription_id, paid_through, paid_plan_id)
    VALUES ($1, 'pro', 'active', 'cus_export_anna', 'sub_export_anna', now() + interval '20 days', 'pro')
    ON CONFLICT (user_id) DO UPDATE SET stripe_customer_id = EXCLUDED.stripe_customer_id, stripe_subscription_id = EXCLUDED.stripe_subscription_id,
      paid_through = EXCLUDED.paid_through, paid_plan_id = EXCLUDED.paid_plan_id`, [c])
  const audit = '00000000-0000-4000-8000-0000000000a1'
  await db.query(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, stripe_subscription_id, amount, currency, decision, decided_at, decided_by, decision_audit_id, admin_attempts)
    VALUES ('evt_export_anna', 'billing_country', $1, 'sub_export_anna', NULL, NULL, 'approved', now(), 'admin-hemlig', $2, 3)`, [c, audit])
  await db.query(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, amount, currency) VALUES ('evt_export_anna_retur', 'charge.refunded', $1, 5000, 'sek')`, [c])
  await db.query(`INSERT INTO billing_reviews (stripe_event_id, type, user_id) VALUES ('evt_export_bertil', 'billing_country', $1)`, [d])
  const annaReview = (await db.query<{ id: string }>(`SELECT id FROM billing_reviews WHERE stripe_event_id = 'evt_export_anna'`)).rows[0].id
  const bertilReview = (await db.query<{ id: string }>(`SELECT id FROM billing_reviews WHERE stripe_event_id = 'evt_export_bertil'`)).rows[0].id
  await db.query(`INSERT INTO billing_review_audit (audit_id, review_id, admin_user_id, action, environment, result, finished_at) VALUES ($1, $2, 'admin-hemlig', 'approve', 'preview', 'ok', now())`, [audit, annaReview])
  await db.query(`INSERT INTO billing_review_audit (audit_id, review_id, admin_user_id, action, environment, result, finished_at) VALUES ('00000000-0000-4000-8000-0000000000b2', $1, 'admin-hemlig', 'reject', 'preview', 'denied', now())`, [bertilReview])

  const data = await (await exportAs(cecilia, PASSWORD)).json() as {
    subscription: Record<string, unknown>; billingReviews: Record<string, unknown>[]; billingReviewActions: Record<string, unknown>[] }
  assert.equal(data.subscription.stripe_customer_id, 'cus_export_anna')
  assert.equal(data.subscription.stripe_subscription_id, 'sub_export_anna')
  assert.equal(data.subscription.paid_plan_id, 'pro')
  assert.ok(data.subscription.paid_through)
  assert.deepEqual(data.billingReviews.map(r => [r.type, r.status, r.amount, r.currency, r.stripe_subscription_id]),
    [['billing_country', 'godkänt', null, null, 'sub_export_anna'], ['charge.refunded', 'pågår', 5000, 'sek', null]])
  assert.ok(data.billingReviews[0].decided_at)
  assert.deepEqual(data.billingReviewActions.map(a => [String(a.review_id), a.action, a.result]), [[String(annaReview), 'approve', 'ok']])
  const raw = JSON.stringify(data)
  for (const hidden of ['admin-hemlig', 'evt_export_bertil', 'evt_export_anna', audit, 'admin_attempts', 'claimed_at', 'decided_by', 'environment', 'reject'])
    assert.ok(!raw.includes(hidden), `exporten innehåller inte ${hidden}`)
  // David ser bara sitt eget ärende och sin egen åtgärd
  const other = await (await exportAs(david, PASSWORD)).json() as { billingReviews: Record<string, unknown>[]; billingReviewActions: Record<string, unknown>[] }
  assert.equal(other.billingReviews.length, 1)
  assert.ok(!JSON.stringify(other).includes('sub_export_anna') && !JSON.stringify(other).includes('admin-hemlig'))
  assert.deepEqual(other.billingReviewActions.map(a => a.action), ['reject'])
})

test('radering kräver inloggning, bekräftelse och rätt lösenord', async () => {
  assert.equal((await deleteRoute.POST(request('/api/account/delete', { body: { password: PASSWORD, confirmation: 'RADERA' } }))).status, 401)
  assert.equal((await deleteRoute.POST(request('/api/account/delete', { body: { password: PASSWORD }, cookie: anna }))).status, 400)
  assert.equal((await deleteRoute.POST(request('/api/account/delete', { body: { password: 'fel', confirmation: 'RADERA' }, cookie: anna }))).status, 403)
  assert.ok(await idOf('konto-anna@example.se'), 'kontot finns kvar')
})

test('radering tar bort kontot och all kopplad data, men inte det andra kontot', async () => {
  const res = await deleteRoute.POST(request('/api/account/delete', { body: { password: PASSWORD, confirmation: 'RADERA' }, cookie: anna }))
  assert.equal(res.status, 200)
  assert.match(res.headers.getSetCookie().join(';'), /zoltra\.session_token=;/)

  const tables = ['sessions', 'accounts', 'subscriptions', 'usage_counters', 'company_profiles', 'user_preferences',
    'email_generations', 'lead_contacts', 'terms_acceptances']
  for (const t of tables) {
    const col = ['sessions', 'accounts'].includes(t) ? '"userId"' : 'user_id'
    const { rows } = await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${t} WHERE ${col} = $1`, [ids.anna])
    assert.equal(rows[0].n, 0, t)
  }
  assert.equal(await idOf('konto-anna@example.se'), undefined)

  // Undantaget: hashvärdet som hindrar nya gratiskrediter sparas
  const hash = load<typeof import('@/lib/usage')>('@/lib/usage').freeCreditEmailHash('konto-anna@example.se')
  assert.ok(hash.startsWith('h1:'))
  const { rows: claims } = await db.query<{ user_id: string }>('SELECT user_id FROM free_credit_claims WHERE email_hash = $1', [hash])
  assert.equal(claims.length, 1)
  assert.equal(claims[0].user_id, 'raderat-konto')
  // Osaltad SHA-256 sparas inte
  const legacy = createHash('sha256').update('konto-anna@example.se').digest('hex')
  assert.equal((await db.query('SELECT 1 FROM free_credit_claims WHERE email_hash = $1', [legacy])).rows.length, 0)

  // Den gamla sessionen fungerar inte och inloggning är inte möjlig
  const history = load<typeof HistoryRoute>('@/app/api/history/route')
  assert.equal((await history.GET(request('/api/history', { cookie: anna }))).status, 401)
  const signIn = await authRoute.POST(request('/api/auth/sign-in/email', { body: { email: 'konto-anna@example.se', password: PASSWORD } }))
  assert.equal(signIn.status, 401)
  assert.ok(!cookiesFrom(signIn).includes('session_token'))

  // Bertil är opåverkad
  const bertilExport = JSON.parse(await (await exportAs(bertil, PASSWORD)).text())
  assert.equal(bertilExport.account.email, 'konto-bertil@example.se')
  assert.equal(bertilExport.savedLeads.length, 1)
  assert.equal(bertilExport.companyProfile.company_name, 'Bertil AB')
})

test('upprepade försök med fel lösenord begränsas', async () => {
  const statuses: number[] = []
  for (let i = 0; i < 12; i++) statuses.push((await exportAs(bertil, 'gissning')).status)
  assert.ok(statuses.includes(429), statuses.join(','))
})

test('radering spärras så länge ett Stripe-abonnemang inte är avslutat – oavsett status eller uppsägning', async () => {
  const cookie = await createVerifiedUser(authRoute, 'konto-abonnemang@example.se', PASSWORD)
  const uid = (await idOf('konto-abonnemang@example.se'))!
  const del = () => deleteRoute.POST(request('/api/account/delete', { body: { password: PASSWORD, confirmation: 'RADERA' }, cookie }))
  const set = (status: string, cancel = false) => db.query(
    `UPDATE subscriptions SET stripe_customer_id = 'cus_radera', stripe_subscription_id = 'sub_radera', status = $2, cancel_at_period_end = $3,
       cancel_at = NULL, current_period_end = '2027-01-15T12:00:00Z' WHERE user_id = $1`, [uid, status, cancel])
  for (const [status, cancel, text] of [
    ['incomplete', false, /En betalning för ditt abonnemang håller på att genomföras/],
    ['active', false, /Säg upp ditt abonnemang/],
    ['trialing', false, /Säg upp ditt abonnemang/],
    ['past_due', false, /obetald faktura/],
    ['unpaid', false, /obetald faktura/],
    ['paused', false, /Säg upp ditt abonnemang/],
    ['active', true, /uppsagt och avslutas 15 januari 2027/],
    ['past_due', true, /uppsagt och avslutas/],
  ] as const) {
    await set(status, cancel)
    const res = await del()
    assert.equal(res.status, 409, `${status} uppsagt=${cancel}`)
    const body = await res.json()
    assert.equal(body.code, 'subscription_active')
    assert.match(body.error, text, `${status} uppsagt=${cancel}`)
    assert.ok(await idOf('konto-abonnemang@example.se'), 'kontot finns kvar')
  }
  // Avslutade abonnemang hindrar inte radering
  for (const status of ['incomplete_expired', 'canceled']) {
    await set(status)
    assert.equal(subscriptionBlocksDeletionFor(status), null)
  }
  assert.equal((await del()).status, 200)
  assert.equal(await idOf('konto-abonnemang@example.se'), undefined)
})

const subscriptionBlocksDeletionFor = (status: string) =>
  (require('@/lib/account') as typeof import('@/lib/account')).subscriptionBlocksDeletion(
    ['canceled', 'incomplete_expired'].includes(status) ? null : { status, cancel_at_period_end: false, cancel_at: null, current_period_end: null })

test('radering är stängd vid databasfel: inget raderas om abonnemanget inte kan kontrolleras', async () => {
  const cookie = await createVerifiedUser(authRoute, 'konto-dbfel@example.se', PASSWORD)
  const original = console.error
  console.error = () => {}
  await db.query('ALTER TABLE subscriptions RENAME TO subscriptions_tillfalligt')
  try {
    const res = await deleteRoute.POST(request('/api/account/delete', { body: { password: PASSWORD, confirmation: 'RADERA' }, cookie }))
    assert.equal(res.status, 503)
  } finally {
    await db.query('ALTER TABLE subscriptions_tillfalligt RENAME TO subscriptions')
    console.error = original
  }
  assert.ok(await idOf('konto-dbfel@example.se'), 'kontot finns kvar')
})
