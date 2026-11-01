import { mockFetch } from './setup'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request, startTestDatabase, load, createVerifiedUser, type TestDb } from './helpers'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as LeadsRoute from '@/app/api/leads/route'
import type * as LeadStatusRoute from '@/app/api/leads/[id]/status/route'
import type * as StatsRoute from '@/app/api/stats/route'
import type * as SendRoute from '@/app/api/send/route'
import type * as OutboxRoute from '@/app/api/outbox/route'
import type * as Plans from '@/lib/plans'

// Sparade leads (pipeline) och utskickshistorik (utkorg) mot databasen.
// Funktionerna är inte aktiverade för någon plan: testet aktiverar dem bara i minnet för ett Premium-testkonto.
// Gmail-API:t mockas – inga riktiga mejl skickas.

let db: TestDb
let stopDb: () => Promise<void>
let plans: typeof Plans
let leads: typeof LeadsRoute
let leadStatus: typeof LeadStatusRoute
let stats: typeof StatsRoute
let send: typeof SendRoute
let outbox: typeof OutboxRoute
let pro: string
let free: string

before(async () => {
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  plans = load('@/lib/plans')
  leads = load('@/app/api/leads/route')
  leadStatus = load('@/app/api/leads/[id]/status/route')
  stats = load('@/app/api/stats/route')
  send = load('@/app/api/send/route')
  outbox = load('@/app/api/outbox/route')
  const authRoute = load<typeof AuthRoute>('@/app/api/auth/[...all]/route')
  pro = await createVerifiedUser(authRoute, 'pro@example.se')
  free = await createVerifiedUser(authRoute, 'free@example.se')

  // Premium och de ofärdiga funktionerna aktiveras bara i minnet för det här testet
  Object.assign(plans.PLANS.pro_max, { enabled: true, canSendEmail: true, canViewPipeline: true, canViewStats: true })
  await db.query(`UPDATE subscriptions SET plan_id = 'pro_max', status = 'active',
                    current_period_start = NOW() - INTERVAL '1 day', current_period_end = NOW() + INTERVAL '29 days'
                  WHERE user_id = (SELECT id FROM users WHERE email = 'pro@example.se')`)
  await db.query(`INSERT INTO connected_accounts (user_id, provider, email, access_token, refresh_token, expires_at)
                  SELECT id, 'gmail', 'pro@gmail.example', 'test-token', 'test-refresh', NOW() + INTERVAL '1 hour'
                  FROM users WHERE email = 'pro@example.se'`)
})
after(async () => {
  Object.assign(plans.PLANS.pro_max, { enabled: false, canSendEmail: false, canViewPipeline: false, canViewStats: false })
  await stopDb()
})

const sendsUsed = async () => Number((await db.query<{ n: number }>(
  `SELECT COALESCE(SUM(sends_used), 0) AS n FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = 'pro@example.se'`
)).rows[0].n)

// ─── Sparade leads ─────────────────────────────────────────────────────────

test('sparade leads: skapa, lista, ändra status och räkna bokade möten', async () => {
  const created = await leads.POST(request('/api/leads', {
    body: { name: 'Anna Andersson', email: 'anna@kund.example', company: 'Kund AB', notes: 'Träffades på mässa' }, cookie: pro,
  }))
  assert.equal(created.status, 201)
  const { lead } = await created.json()
  assert.equal(lead.status, 'ny')

  const list = await (await leads.GET(request('/api/leads', { cookie: pro }))).json()
  assert.deepEqual(list.leads.map((l: { email: string }) => l.email), ['anna@kund.example'])

  const updated = await leadStatus.PUT(
    request(`/api/leads/${lead.id}/status`, { method: 'PUT', body: { status: 'möte_bokat' }, cookie: pro }),
    { params: Promise.resolve({ id: lead.id }) }
  )
  assert.equal((await updated.json()).lead.status, 'möte_bokat')

  const invalid = await leadStatus.PUT(
    request(`/api/leads/${lead.id}/status`, { method: 'PUT', body: { status: 'kund' }, cookie: pro }),
    { params: Promise.resolve({ id: lead.id }) }
  )
  assert.equal(invalid.status, 400)

  assert.equal((await (await stats.GET(request('/api/stats', { cookie: pro }))).json()).meetings, 1)
})

test('sparade leads: ett annat konto (Free) ser bara sina egna och kan inte ändra andras', async () => {
  assert.equal((await leads.POST(request('/api/leads', { body: { name: 'X', email: 'x@kund.example' }, cookie: free }))).status, 201)
  const own = (await (await leads.GET(request('/api/leads', { cookie: free }))).json()).leads
  assert.deepEqual(own.map((l: { email: string }) => l.email), ['x@kund.example'])

  const { rows } = await db.query<{ id: string }>(`SELECT id FROM lead_contacts WHERE email = 'anna@kund.example'`)
  const res = await leadStatus.PUT(
    request(`/api/leads/${rows[0].id}/status`, { method: 'PUT', body: { status: 'avböjt' }, cookie: free }),
    { params: Promise.resolve({ id: rows[0].id }) }
  )
  assert.equal(res.status, 404)
  assert.equal((await db.query<{ status: string }>('SELECT status FROM lead_contacts WHERE id = $1', [rows[0].id])).rows[0].status, 'möte_bokat')
})

// ─── Utskickshistorik ──────────────────────────────────────────────────────

const MAIL = { to: 'anna@kund.example', leadName: 'Anna Andersson', subject: 'Hej Anna', body: 'Hej!' }

test('utskick är avstängt i första lanseringen: inga Gmail-anrop, ingen kvot, ingen historik', async () => {
  const gmailCalls: string[] = []
  mockFetch(url => {
    if (url.startsWith('https://gmail.googleapis.com/')) gmailCalls.push(url)
    return undefined
  })
  for (const cookie of [pro, free]) {
    assert.equal((await send.POST(request('/api/send', { body: MAIL, cookie }))).status, 404)
    assert.deepEqual((await (await outbox.GET(request('/api/outbox', { cookie }))).json()).entries, [])
  }
  assert.equal(gmailCalls.length, 0)
  assert.equal(await sendsUsed(), 0)
})
