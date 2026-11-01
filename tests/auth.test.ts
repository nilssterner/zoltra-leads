import { fetchCalls, sentEmails } from './setup'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request, cookiesFrom, waitForEmail, verificationLink, startTestDatabase, load, createVerifiedUser, type TestDb } from './helpers'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as OutboxRoute from '@/app/api/outbox/route'
import type * as SequencesRoute from '@/app/api/sequences/route'
import type * as SequenceRoute from '@/app/api/sequences/[id]/route'
import type * as EnrollRoute from '@/app/api/sequences/[id]/enroll/route'
import type * as LeadsRoute from '@/app/api/leads/route'
import type * as LeadStatusRoute from '@/app/api/leads/[id]/status/route'
import type * as ConnectedAccountRoute from '@/app/api/connected-account/route'
import type * as StatsRoute from '@/app/api/stats/route'
import type * as SendRoute from '@/app/api/send/route'

let db: TestDb
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let findLeads: typeof FindLeadsRoute.POST
let outbox: typeof OutboxRoute
let sequences: typeof SequencesRoute
let sequence: typeof SequenceRoute
let enroll: typeof EnrollRoute
let leads: typeof LeadsRoute
let leadStatus: typeof LeadStatusRoute
let connectedAccount: typeof ConnectedAccountRoute
let stats: typeof StatsRoute
let send: typeof SendRoute

before(async () => {
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  authRoute = load('@/app/api/auth/[...all]/route')
  findLeads = load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST
  outbox = load('@/app/api/outbox/route')
  sequences = load('@/app/api/sequences/route')
  sequence = load('@/app/api/sequences/[id]/route')
  enroll = load('@/app/api/sequences/[id]/enroll/route')
  leads = load('@/app/api/leads/route')
  leadStatus = load('@/app/api/leads/[id]/status/route')
  connectedAccount = load('@/app/api/connected-account/route')
  stats = load('@/app/api/stats/route')
  send = load('@/app/api/send/route')
})
after(() => stopDb())

const params = (id: string) => ({ params: Promise.resolve({ id }) })
const signUp = (email: string, password = 'säkert-lösenord-123') =>
  authRoute.POST(request('/api/auth/sign-up/email', { body: { email, password, name: '' } }))
const signIn = (email: string, password = 'säkert-lösenord-123', ip?: string) =>
  authRoute.POST(request('/api/auth/sign-in/email', { body: { email, password }, ip }))

async function userId(email: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])
  return rows[0].id
}

// ─── Registrering och verifiering ──────────────────────────────────────────

test('registrering skapar overifierat konto med Free-plan och skickar svensk verifieringslänk', async () => {
  const res = await signUp('anna@example.se')
  assert.equal(res.status, 200)
  assert.ok(!cookiesFrom(res).includes('session_token'), 'ingen session före verifiering')

  const { rows } = await db.query<{ emailVerified: boolean; plan_id: string }>(
    `SELECT u."emailVerified", s.plan_id FROM users u JOIN subscriptions s ON s.user_id = u.id WHERE u.email = $1`,
    ['anna@example.se']
  )
  assert.equal(rows[0].emailVerified, false)
  assert.equal(rows[0].plan_id, 'free')

  const mail = await waitForEmail('anna@example.se')
  assert.equal(mail.subject, 'Bekräfta din e-postadress för Zoltra Leads')
  assert.match(mail.text, /aktivera ditt Zoltra-konto/)
  assert.ok(verificationLink(mail.text).startsWith('http://localhost:3000/api/auth/verify-email'))
})

test('inloggning nekas innan e-postadressen är verifierad', async () => {
  const res = await signIn('anna@example.se')
  assert.equal(res.status, 403)
  assert.equal((await res.json()).code, 'EMAIL_NOT_VERIFIED')
  assert.ok(!cookiesFrom(res).includes('session_token'))
})

test('verifieringslänken aktiverar kontot och loggar in', async () => {
  const link = new URL(verificationLink((await waitForEmail('anna@example.se')).text))
  const res = await authRoute.GET(request(link.pathname + link.search))
  assert.ok(cookiesFrom(res).includes('zoltra.session_token'))

  const { rows } = await db.query<{ emailVerified: boolean }>('SELECT "emailVerified" FROM users WHERE email = $1', ['anna@example.se'])
  assert.equal(rows[0].emailVerified, true)
})

test('manipulerad verifieringstoken avvisas', async () => {
  await signUp('bertil@example.se')
  const link = new URL(verificationLink((await waitForEmail('bertil@example.se')).text))
  link.searchParams.set('token', link.searchParams.get('token')!.slice(0, -4) + 'abcd')
  const res = await authRoute.GET(request(link.pathname + link.search))
  assert.ok(!cookiesFrom(res).includes('session_token'))
  const { rows } = await db.query<{ emailVerified: boolean }>('SELECT "emailVerified" FROM users WHERE email = $1', ['bertil@example.se'])
  assert.equal(rows[0].emailVerified, false)
})

test('ett konto per e-postadress, även med annan skiftläge', async () => {
  // Better Auth svarar avsiktligt likadant oavsett om adressen finns (skydd mot kartläggning av konton)
  await signUp('ANNA@example.se', 'annat-lösenord-456')
  const { rows } = await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM users WHERE lower(email) = 'anna@example.se'`)
  assert.equal(rows[0].n, 1)
  // Det befintliga lösenordet gäller fortfarande; det nya gav ingen åtkomst
  assert.equal((await signIn('anna@example.se', 'annat-lösenord-456')).status, 401)
})

test('för kort lösenord avvisas', async () => {
  const res = await signUp('kort@example.se', '1234567')
  assert.equal(res.status, 400)
  assert.equal((await res.json()).code, 'PASSWORD_TOO_SHORT')
})

test('lösenord lagras hashat', async () => {
  const { rows } = await db.query<{ password: string }>(
    `SELECT a.password FROM accounts a JOIN users u ON u.id = a."userId" WHERE u.email = 'anna@example.se'`
  )
  assert.ok(rows[0].password && !rows[0].password.includes('säkert-lösenord-123'))
})

// ─── Inloggning, sessioner och utloggning ──────────────────────────────────

test('fel lösenord ger generiskt fel', async () => {
  const res = await signIn('anna@example.se', 'fel-lösenord-999')
  assert.equal(res.status, 401)
  assert.equal((await res.json()).code, 'INVALID_EMAIL_OR_PASSWORD')
})

test('inloggning ger HttpOnly-session som skyddade rutter godtar', async () => {
  const res = await signIn('anna@example.se')
  assert.equal(res.status, 200)
  const setCookie = res.headers.getSetCookie().find(c => c.startsWith('zoltra.session_token='))!
  assert.match(setCookie, /HttpOnly/i)
  assert.match(setCookie, /SameSite=Lax/i)

  // Inloggad: når valideringen (400) i stället för 401
  const leadsRes = await findLeads(request('/api/find-leads', { body: {}, cookie: cookiesFrom(res), ip: '10.20.0.1' }))
  assert.equal(leadsRes.status, 400)
})

test('utloggning ogiltigförklarar sessionen på servern', async () => {
  const cookie = cookiesFrom(await signIn('anna@example.se'))
  const out = await authRoute.POST(request('/api/auth/sign-out', { body: {}, cookie }))
  assert.equal(out.status, 200)
  const res = await findLeads(request('/api/find-leads', { body: {}, cookie, ip: '10.20.0.2' }))
  assert.equal(res.status, 401)
})

test('förfalskad sessionscookie avvisas', async () => {
  const res = await findLeads(request('/api/find-leads', { body: {}, cookie: 'zoltra.session_token=forfalskad.token', ip: '10.20.0.3' }))
  assert.equal(res.status, 401)
})

test('upprepade felaktiga inloggningar begränsas (429)', async () => {
  const statuses: number[] = []
  for (let i = 0; i < 7; i++) statuses.push((await signIn('anna@example.se', 'fel-lösenord-999', '10.30.0.1')).status)
  assert.ok(statuses.includes(429), `förväntade 429, fick ${statuses.join(',')}`)
})

// ─── Skyddade rutter utan inloggning ───────────────────────────────────────

test('skyddade rutter returnerar 401 eller ingen data utan inloggning', async () => {
  const anon = { ip: '10.40.0.1' }
  assert.equal((await stats.GET(request('/api/stats', anon))).status, 401)
  // Utskick och sekvensstart är avstängda (404) oavsett inloggning
  assert.equal((await send.POST(request('/api/send', { ...anon, body: {} }))).status, 404)
  assert.equal((await leads.POST(request('/api/leads', { ...anon, body: {} }))).status, 401)
  assert.equal((await sequences.POST(request('/api/sequences', { ...anon, body: {} }))).status, 401)
  assert.equal((await sequence.GET(request('/api/sequences/x', anon), params('x'))).status, 401)
  assert.equal((await enroll.POST(request('/api/sequences/x/enroll', { ...anon, body: {} }), params('x'))).status, 404)
  assert.equal((await leadStatus.PUT(request('/api/leads/x/status', { ...anon, body: { status: 'ny' } }), params('x'))).status, 401)
  assert.equal((await connectedAccount.DELETE(request('/api/connected-account', { ...anon, method: 'DELETE' }))).status, 401)
  assert.deepEqual(await (await outbox.GET(request('/api/outbox', anon))).json(), { entries: [] })
  assert.deepEqual(await (await sequences.GET(request('/api/sequences', anon))).json(), { sequences: [] })
  assert.deepEqual(await (await connectedAccount.GET(request('/api/connected-account', anon))).json(), { account: null })
})

// ─── Planer ────────────────────────────────────────────────────────────────

test('konton har Free-plan och kan inte ge sig själva en högre plan', async () => {
  const cookie = cookiesFrom(await signIn('anna@example.se'))
  const forged = `${cookie}; zoltra_quota=${encodeURIComponent(JSON.stringify({ planId: 'pro_max' }))}`
  // Utskick är avstängt – en förfalskad kvotcookie ändrar inte det
  assert.equal((await send.POST(request('/api/send', { body: {}, cookie: forged }))).status, 404)

  // Better Auths profiluppdatering kan inte röra abonnemanget
  await authRoute.POST(request('/api/auth/update-user', { body: { plan_id: 'pro_max', name: 'Anna' }, cookie }))
  const { rows } = await db.query<{ plan_id: string }>('SELECT plan_id FROM subscriptions WHERE user_id = $1', [await userId('anna@example.se')])
  assert.equal(rows[0].plan_id, 'free')
})

// ─── Dataisolering mellan konton ───────────────────────────────────────────

test('en användare kan inte läsa eller ändra en annan användares data', async () => {
  const aliceCookie = await createVerifiedUser(authRoute, 'alice@example.se')
  const bobCookie = await createVerifiedUser(authRoute, 'bob@example.se')
  const alice = await userId('alice@example.se')

  const seq = (await db.query<{ id: string }>(
    `INSERT INTO sequences (user_id, name, steps) VALUES ($1, 'Alices sekvens', '[{"delay_days":0,"subject":"Hej","body":"Text"}]') RETURNING id`, [alice]
  )).rows[0].id
  const enrollment = (await db.query<{ id: string }>(
    `INSERT INTO sequence_enrollments (sequence_id, user_id, lead_email) VALUES ($1, $2, 'kund@example.se') RETURNING id`, [seq, alice]
  )).rows[0].id
  const lead = (await db.query<{ id: string }>(
    `INSERT INTO lead_contacts (user_id, name, email) VALUES ($1, 'Kund', 'kund@example.se') RETURNING id`, [alice]
  )).rows[0].id
  await db.query(`INSERT INTO outbox (user_id, lead_email, subject, body) VALUES ($1, 'kund@example.se', 'Hej', 'Text')`, [alice])
  await db.query(
    `INSERT INTO connected_accounts (user_id, provider, email, access_token, expires_at) VALUES ($1, 'gmail', 'alice@gmail.com', 'token', NOW())`, [alice]
  )

  const asBob = (path: string, init: { method?: string; body?: unknown } = {}) => request(path, { ...init, cookie: bobCookie })

  // Läsning
  assert.deepEqual((await (await outbox.GET(asBob('/api/outbox'))).json()).entries, [])
  assert.deepEqual((await (await sequences.GET(asBob('/api/sequences'))).json()).sequences, [])
  assert.equal((await sequence.GET(asBob(`/api/sequences/${seq}`), params(seq))).status, 404)
  assert.equal((await (await connectedAccount.GET(asBob('/api/connected-account'))).json()).account, null)

  // Ändring och radering
  assert.equal((await sequence.PUT(asBob(`/api/sequences/${seq}`, { method: 'PUT', body: { name: 'Kapad' } }), params(seq))).status, 404)
  await sequence.DELETE(asBob(`/api/sequences/${seq}`, { method: 'DELETE' }), params(seq))
  const enrollRes = await enroll.POST(asBob(`/api/sequences/${seq}/enroll`, { body: { leadEmail: 'x@example.se' } }), params(seq))
  assert.ok([402, 404].includes(enrollRes.status), `Bob ska nekas, fick ${enrollRes.status}`)
  await enroll.DELETE(asBob(`/api/sequences/${enrollment}/enroll`, { method: 'DELETE' }), params(enrollment))
  assert.equal((await leadStatus.PUT(asBob(`/api/leads/${lead}/status`, { method: 'PUT', body: { status: 'avböjt' } }), params(lead))).status, 404)
  await connectedAccount.DELETE(asBob('/api/connected-account', { method: 'DELETE' }))

  // Alices data är orörd
  const check = async (sql: string, id: string) => (await db.query<Record<string, unknown>>(sql, [id])).rows[0]
  assert.equal((await check('SELECT name FROM sequences WHERE id = $1', seq))?.name, 'Alices sekvens')
  assert.equal((await check('SELECT status FROM sequence_enrollments WHERE id = $1', enrollment))?.status, 'active')
  assert.equal((await check('SELECT status FROM lead_contacts WHERE id = $1', lead))?.status, 'ny')
  assert.ok(await check('SELECT id FROM connected_accounts WHERE user_id = $1', alice))

  // …och Alice själv ser den
  assert.equal((await (await outbox.GET(request('/api/outbox', { cookie: aliceCookie }))).json()).entries.length, 1)
  assert.equal((await (await connectedAccount.GET(request('/api/connected-account', { cookie: aliceCookie }))).json()).account.email, 'alice@gmail.com')
})

test('inga externa anrop eller riktiga mejl gjordes', () => {
  assert.equal(fetchCalls.length, 0)
  assert.ok(sentEmails.every(m => m.to.endsWith('@example.se')))
})

test('registrering med tillfällig e-postadress nekas utan att konto skapas; vanliga adresser fungerar', async () => {
  const { isDisposableEmail } = load<typeof import('@/lib/disposableEmail')>('@/lib/disposableEmail')
  assert.equal(isDisposableEmail('kalle@mailinator.com'), true)
  assert.equal(isDisposableEmail('kalle@x.yopmail.com'), true)
  for (const ok of ['anna@gmail.com', 'info@foretag.se', 'kalle@outlook.com', 'nils@mail.com']) assert.equal(isDisposableEmail(ok), false, ok)

  const res = await authRoute.POST(request('/api/auth/sign-up/email', { body: { email: 'gratis@mailinator.com', password: 'säkert-lösenord-123', name: '' } }))
  assert.equal(res.status, 400)
  const body = await res.json()
  assert.equal(body.code, 'DISPOSABLE_EMAIL')
  assert.match(body.message, /Tillfälliga e-postadresser kan inte användas/)
  assert.equal((await db.query(`SELECT 1 FROM users WHERE email = 'gratis@mailinator.com'`)).rows.length, 0)
})
