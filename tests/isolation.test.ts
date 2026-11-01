import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { BASE, request, startTestDatabase, load, createVerifiedUser, type TestDb } from './helpers'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as LeadsRoute from '@/app/api/leads/route'
import type * as LeadItemRoute from '@/app/api/leads/[id]/route'
import type * as LeadStatusRoute from '@/app/api/leads/[id]/status/route'
import type * as StatsRoute from '@/app/api/stats/route'
import type * as PreferencesRoute from '@/app/api/preferences/route'
import type * as ProfileRoute from '@/app/api/profile/route'
import type * as BillingStatusRoute from '@/app/api/billing/status/route'
import type * as BillingSyncRoute from '@/app/api/billing/sync/route'
import type * as QuotaRoute from '@/app/api/quota/route'
import type * as SequenceRoute from '@/app/api/sequences/[id]/route'
import type * as EnrollRoute from '@/app/api/sequences/[id]/enroll/route'
import type * as Usage from '@/lib/usage'

// Dataisolering mellan två konton (Anna och Bertil): Bertil kan varken läsa eller ändra Annas leads, statistik,
// inställningar, abonnemang eller krediter – inte heller genom att byta id i anropet. Inga externa anrop görs.

let db: TestDb
let stopDb: () => Promise<void>
let usage: typeof Usage
let anna: string
let bertil: string
let annaId: string
let annaLeadId: string

const params = (id: string) => ({ params: Promise.resolve({ id }) })
const route = <T>(id: string) => load<T>(id)
const json = async (res: Response) => res.json()

before(async () => {
  const started = await startTestDatabase()
  db = started.db
  stopDb = started.stop
  usage = load('@/lib/usage')
  const authRoute = load<typeof AuthRoute>('@/app/api/auth/[...all]/route')
  anna = await createVerifiedUser(authRoute, 'iso-anna@example.se')
  bertil = await createVerifiedUser(authRoute, 'iso-bertil@example.se')
  annaId = (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', ['iso-anna@example.se'])).rows[0].id

  // Annas data: ett sparat lead med bokat möte, en genomförd sökning och ett (test)abonnemang från Stripe
  const saved = await route<typeof LeadsRoute>('@/app/api/leads/route').POST(request('/api/leads', {
    body: { name: 'Annas kund AB', email: 'kund@anna.example', phone: '031-111 11 11', placeId: 'scb:9001', source: 'scb' }, cookie: anna,
  }))
  annaLeadId = (await json(saved)).lead.id
  await db.query(`UPDATE lead_contacts SET status = 'möte_bokat' WHERE id = $1`, [annaLeadId])
  assert.ok((await usage.reserveUsage(annaId, 'leadSearch')).ok)
  await db.query(
    `UPDATE subscriptions SET stripe_customer_id = 'cus_iso_anna', stripe_subscription_id = 'sub_iso_anna', plan_id = 'pro', status = 'active'
     WHERE user_id = $1`, [annaId]
  )
})
after(async () => { await stopDb() })

async function annaLead() {
  return (await db.query<{ status: string; email: string; phone: string; name: string }>(
    'SELECT status, email, phone, name FROM lead_contacts WHERE id = $1', [annaLeadId]
  )).rows[0]
}

test('isolering: sparade leads kan inte läsas, ändras eller raderas av ett annat konto via id', async () => {
  const leads = route<typeof LeadsRoute>('@/app/api/leads/route')
  const asBertil = (path: string, init: { method?: string; body?: unknown } = {}) => request(path, { ...init, cookie: bertil })

  assert.deepEqual((await json(await leads.GET(asBertil('/api/leads')))).leads, [])
  const status = await route<typeof LeadStatusRoute>('@/app/api/leads/[id]/status/route')
    .PUT(asBertil(`/api/leads/${annaLeadId}/status`, { method: 'PUT', body: { status: 'avböjt' } }), params(annaLeadId))
  assert.equal(status.status, 404)
  const del = await route<typeof LeadItemRoute>('@/app/api/leads/[id]/route')
    .DELETE(asBertil(`/api/leads/${annaLeadId}`, { method: 'DELETE' }), params(annaLeadId))
  assert.equal(del.status, 404)

  // Samma arbetsställe sparat av Bertil blir hans egen rad – Annas uppgifter skrivs inte över
  const own = await leads.POST(asBertil('/api/leads', { body: { name: 'Kapad AB', email: 'kapad@bertil.example', phone: '000', placeId: 'scb:9001', source: 'scb' } }))
  assert.equal(own.status, 201)
  assert.notEqual((await json(own)).lead.id, annaLeadId)
  assert.deepEqual(await annaLead(), { status: 'möte_bokat', email: 'kund@anna.example', phone: '031-111 11 11', name: 'Annas kund AB' })
  assert.deepEqual((await json(await leads.GET(request('/api/leads', { cookie: anna })))).leads.map((l: { id: string }) => l.id), [annaLeadId])
})

test('isolering: statistiken räknar bara det egna kontots leads och sökningar', async () => {
  const stats = route<typeof StatsRoute>('@/app/api/stats/route')
  const forAnna = await json(await stats.GET(request('/api/stats', { cookie: anna })))
  const forBertil = await json(await stats.GET(request('/api/stats', { cookie: bertil })))
  assert.equal(forAnna.meetings, 1)
  assert.equal(forAnna.savedLeads, 1)
  assert.equal(forAnna.leadSearches, 1)
  assert.equal(forBertil.meetings, 0, 'Annas bokade möte syns inte för Bertil')
  assert.equal(forBertil.savedLeads, 1, 'bara Bertils eget lead')
  assert.equal(forBertil.leadSearches, 0)
})

test('isolering: mejlinställningar och företagsprofil är per konto; ett id i anropet ignoreras', async () => {
  const prefs = route<typeof PreferencesRoute>('@/app/api/preferences/route')
  const profile = route<typeof ProfileRoute>('@/app/api/profile/route')
  const annaProfile = { companyName: 'Annas Städ AB', companyDescription: 'Kontorsstädning', targetAudience: 'kontor', companyCity: 'Göteborg' }

  assert.equal((await prefs.PUT(request('/api/preferences', { method: 'PUT', body: { tone: 'Säljande', length: 'Långt', language: 'Engelska' }, cookie: anna }))).status, 200)
  assert.equal((await profile.PUT(request('/api/profile', { method: 'PUT', body: annaProfile, cookie: anna }))).status, 200)

  assert.equal((await json(await prefs.GET(request('/api/preferences', { cookie: bertil })))).settings, null)
  assert.equal((await json(await profile.GET(request('/api/profile', { cookie: bertil })))).profile, null)

  // Bertil försöker skriva till Annas konto genom att skicka hennes id: bara hans egna rader påverkas
  await prefs.PUT(request('/api/preferences', { method: 'PUT', body: { tone: 'Avslappnad', length: 'Kort', language: 'Svenska', userId: annaId }, cookie: bertil }))
  await profile.PUT(request('/api/profile', { method: 'PUT', body: { ...annaProfile, companyName: 'Kapat AB', userId: annaId }, cookie: bertil }))
  assert.deepEqual((await json(await prefs.GET(request('/api/preferences', { cookie: anna })))).settings, { tone: 'Säljande', length: 'Långt', language: 'Engelska' })
  assert.deepEqual((await json(await profile.GET(request('/api/profile', { cookie: anna })))).profile, annaProfile)
  assert.equal((await json(await profile.GET(request('/api/profile', { cookie: bertil })))).profile.companyName, 'Kapat AB')
})

test('isolering: abonnemang och krediter visas och ändras bara för det egna kontot', async () => {
  const status = route<typeof BillingStatusRoute>('@/app/api/billing/status/route')
  const quota = route<typeof QuotaRoute>('@/app/api/quota/route')

  const annaSub = (await json(await status.GET(request('/api/billing/status', { cookie: anna })))).subscription
  const bertilSub = (await json(await status.GET(request('/api/billing/status', { cookie: bertil })))).subscription
  assert.equal(annaSub.stripePlanId, 'pro')
  assert.equal(bertilSub.stripePlanId, null, 'Annas Stripe-abonnemang syns inte för Bertil')
  assert.equal(bertilSub.status, null)
  assert.equal(bertilSub.canManage, false)
  assert.ok(!JSON.stringify(bertilSub).includes('cus_iso_anna') && !JSON.stringify(annaSub).includes('cus_iso_anna'), 'kund-id lämnar aldrig servern')

  const annaBefore = (await json(await quota.GET(request('/api/quota', { cookie: anna })))).quota
  const bertilBefore = (await json(await quota.GET(request('/api/quota', { cookie: bertil })))).quota
  assert.equal(bertilBefore.creditsUsed, 0)
  assert.equal(bertilBefore.leadSearchesUsed, 0)

  // Bertils förbrukning påverkar inte Annas saldo och tvärtom
  const bertilId = (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', ['iso-bertil@example.se'])).rows[0].id
  assert.ok((await usage.reserveUsage(bertilId, 'emailGeneration')).ok)
  const annaAfter = (await json(await quota.GET(request('/api/quota', { cookie: anna })))).quota
  assert.deepEqual([annaAfter.creditsUsed, annaAfter.leadSearchesUsed], [annaBefore.creditsUsed, annaBefore.leadSearchesUsed])
  assert.equal((await json(await quota.GET(request('/api/quota', { cookie: bertil })))).quota.creditsUsed, 1)

  // Synkronisering för Bertil rör aldrig Annas Stripe-kund (han har ingen egen: inget anrop görs)
  const sync = await route<typeof BillingSyncRoute>('@/app/api/billing/sync/route').POST(request('/api/billing/sync', { method: 'POST', cookie: bertil }))
  assert.deepEqual(await json(sync), { synced: false })
  const row = (await db.query<{ plan_id: string; status: string; stripe_customer_id: string }>(
    'SELECT plan_id, status, stripe_customer_id FROM subscriptions WHERE user_id = $1', [annaId]
  )).rows[0]
  assert.deepEqual(row, { plan_id: 'pro', status: 'active', stripe_customer_id: 'cus_iso_anna' })
})

test('ogiltigt id eller trasig JSON ger 400 (inte 500); inloggning kontrolleras först', async () => {
  const status = route<typeof LeadStatusRoute>('@/app/api/leads/[id]/status/route')
  const sequence = route<typeof SequenceRoute>('@/app/api/sequences/[id]/route')
  const enroll = route<typeof EnrollRoute>('@/app/api/sequences/[id]/enroll/route')
  const bad = "x' OR '1'='1"
  const raw = (path: string, method: string, body: string) => new NextRequest(`${BASE}${path}`, {
    method, body, headers: { cookie: anna, origin: BASE, 'content-type': 'application/json', 'x-real-ip': '10.77.0.1' },
  })

  // Utan inloggning: 401 även med ogiltigt id
  assert.equal((await status.PUT(request('/api/leads/x/status', { method: 'PUT', body: { status: 'ny' } }), params(bad))).status, 401)
  assert.equal((await sequence.GET(request('/api/sequences/x'), params(bad))).status, 401)

  // Ogiltigt id
  assert.equal((await status.PUT(request('/api/leads/x/status', { method: 'PUT', body: { status: 'ny' }, cookie: anna }), params(bad))).status, 400)
  assert.equal((await sequence.GET(request('/api/sequences/x', { cookie: anna }), params(bad))).status, 400)
  assert.equal((await sequence.PUT(request('/api/sequences/x', { method: 'PUT', body: { name: 'X' }, cookie: anna }), params(bad))).status, 400)
  assert.equal((await sequence.DELETE(request('/api/sequences/x', { method: 'DELETE', cookie: anna }), params(bad))).status, 400)
  assert.equal((await enroll.DELETE(request('/api/sequences/x/enroll', { method: 'DELETE', cookie: anna }), params(bad))).status, 400)

  // Trasig JSON med giltigt id
  assert.equal((await status.PUT(raw(`/api/leads/${annaLeadId}/status`, 'PUT', '{"status":'), params(annaLeadId))).status, 400)
  const seqId = '00000000-0000-4000-8000-000000000000'
  assert.equal((await sequence.PUT(raw(`/api/sequences/${seqId}`, 'PUT', 'inte json'), params(seqId))).status, 400)
  assert.equal((await annaLead()).status, 'möte_bokat', 'ingenting ändrades')

  // Giltigt men okänt id ger fortfarande 404
  assert.equal((await sequence.GET(request(`/api/sequences/${seqId}`, { cookie: anna }), params(seqId))).status, 404)
})
