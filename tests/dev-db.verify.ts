import { mockFetch, fetchCalls, resetFetchCalls } from './setup'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Pool } from 'pg'
import { request, startMockClaude, load, createVerifiedUser } from './helpers'
import QuotaBar from '@/components/QuotaBar'
import MIGRATIONS from '../lib/db/migrations.json'
import type { UserQuota } from '@/lib/quota'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as GenerateEmailRoute from '@/app/api/generate-email/route'
import type * as QuotaRoute from '@/app/api/quota/route'
import type * as Usage from '@/lib/usage'
import type * as Plans from '@/lib/plans'

// Verifierar kreditsystemet mot den lokala UTVECKLINGSDATABASEN (npm run db:start måste vara igång).
//   npm run verify:dev
// Adressen är fast och läses aldrig från miljön – produktion kan inte nås härifrån.
// Skapar egna testkonton med unikt prefix och raderar dem efteråt. AI och Google är mockade.

const DEV_URL = 'postgres://zoltra:zoltra_local@127.0.0.1:54329/zoltra_dev?sslmode=disable'
const PREFIX = `verifiering-${Date.now()}`
const email = (name: string) => `${PREFIX}-${name}@example.se`

let pool: Pool
let claude: Awaited<ReturnType<typeof startMockClaude>>
let authRoute: typeof AuthRoute
let findLeads: typeof FindLeadsRoute.POST
let generateEmail: typeof GenerateEmailRoute.POST
let quotaRoute: typeof QuotaRoute
let usage: typeof Usage
let plans: typeof Plans
const cookies: Record<string, string> = {}
const ids: Record<string, string> = {}

async function newUser(name: string) {
  cookies[name] = await createVerifiedUser(authRoute, email(name))
  ids[name] = (await pool.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email(name)])).rows[0].id
}

/** Simulerad, verifierad abonnemangsstatus – så som Stripe-webhooks senare ska sätta den på servern. */
async function simulatePaid(name: string, planId: 'pro' | 'pro_max') {
  await pool.query(
    `UPDATE subscriptions SET plan_id = $2, status = 'active',
       current_period_start = NOW() - INTERVAL '1 day', current_period_end = NOW() + INTERVAL '29 days'
     WHERE user_id = $1`,
    [ids[name], planId]
  )
}

async function quotaOf(name: string): Promise<UserQuota> {
  return (await (await quotaRoute.GET(request('/api/quota', { cookie: cookies[name] }))).json()).quota
}

const shown = (quota: UserQuota) =>
  renderToStaticMarkup(createElement(QuotaBar, { quota })).replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')

// ─── Mockar ────────────────────────────────────────────────────────────────

const RESULT = JSON.stringify({
  customerAnalysis: 'Ett kafé.',
  emails: [{ subject: 'A', body: 'Ett' }, { subject: 'B', body: 'Två' }, { subject: 'C', body: 'Tre' }],
  linkedinMessage: 'Hej', followUpEmail: 'Uppföljning',
})
let placesStatus = 200

function googleMocks() {
  mockFetch((url) => {
    if (url.startsWith('https://maps.googleapis.com/maps/api/geocode/json')) {
      return Response.json({ status: 'OK', results: [{ geometry: { location: { lat: 57.7, lng: 11.97 } } }] })
    }
    if (url === 'https://places.googleapis.com/v1/places:searchText') {
      if (placesStatus !== 200) return new Response('fel', { status: placesStatus })
      return Response.json({ places: [{ id: 'p1', displayName: { text: 'Kafé Test' }, location: { latitude: 57.701, longitude: 11.97 } }] })
    }
    return undefined
  })
}

const SEARCH = { leadIndustry: 'kafé', searchCity: 'Göteborg', searchRadiusKm: 25, companyName: 'Test AB', companyDescription: 'Kaffe', productService: 'Kaffe', targetAudience: 'Kaféer' }
const EMAIL_BODY = {
  companyName: 'Test AB', companyDescription: 'Kaffe', productService: 'Kaffe', targetAudience: 'Kaféer', companyCity: 'Göteborg',
  prospectName: 'Kafé Test', prospectEmail: '', prospectWebsite: '', prospectIndustry: 'Kafé', prospectProblem: '',
  tone: 'Professionell', length: 'Kort', language: 'Svenska', cta: 'Boka möte',
}

const search = (name: string) => findLeads(request('/api/find-leads', { body: SEARCH, cookie: cookies[name] }))
const generate = (name: string, previousSubjects?: string[]) =>
  generateEmail(request('/api/generate-email', { body: { ...EMAIL_BODY, previousSubjects }, cookie: cookies[name] }))

// ─── Uppsättning och städning ──────────────────────────────────────────────

before(async () => {
  pool = new Pool({ connectionString: DEV_URL, max: 2 })
  const { rows } = await pool.query<{ db: string; port: number }>('SELECT current_database() AS db, inet_server_port() AS port')
  assert.deepEqual({ ...rows[0] }, { db: 'zoltra_dev', port: 54329 }, 'Fel databas – avbryter')

  process.env.DATABASE_URL = DEV_URL
  process.env.GOOGLE_PLACES_API_KEY = 'test-places-key'
  claude = await startMockClaude()
  claude.respond(prompt => ({ status: 200, text: prompt.includes('KANDIDATER') ? '{"ranking": [], "bestId": null}' : RESULT }))

  authRoute = load('@/app/api/auth/[...all]/route')
  findLeads = load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST
  generateEmail = load<typeof GenerateEmailRoute>('@/app/api/generate-email/route').POST
  quotaRoute = load('@/app/api/quota/route')
  usage = load('@/lib/usage')
  plans = load('@/lib/plans')

  for (const name of ['free', 'pro', 'premium', 'samtidig', 'isolerad']) await newUser(name)
})

beforeEach(() => {
  resetFetchCalls()
  placesStatus = 200
  googleMocks()
})

after(async () => {
  plans.PLANS.pro.enabled = false
  plans.PLANS.pro_max.enabled = false
  // Ta bort testkontona (all användardata följer med via ON DELETE CASCADE, se user-fk-schema.sql)
  await pool.query('DELETE FROM free_credit_claims WHERE user_id = ANY($1)', [Object.values(ids)])
  const { rowCount } = await pool.query('DELETE FROM users WHERE email LIKE $1', [`${PREFIX}-%`])
  console.log(`Städning: ${rowCount} testkonton borttagna`)
  await load<{ pool: Pool | null }>('@/lib/db').pool?.end()
  await pool.end()
  await claude.stop()
})

// ─── Verifiering ───────────────────────────────────────────────────────────

test('rätt lokal databas med alla migreringar, inklusive kreditsystemet', async () => {
  const { rows } = await pool.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY applied_at, name')
  assert.deepEqual(rows.map(r => r.name).sort(), [...MIGRATIONS].sort())
  const col = await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'usage_counters' AND column_name = 'credits_used'`)
  assert.equal(col.rowCount, 1)
})

test('Free: 30 krediter – leadsökning 10, tre mejlförslag 1, omgenerering 1', async () => {
  assert.deepEqual(await quotaOf('free'), { planId: 'free', creditsUsed: 0, creditsLimit: 30, leadSearchesUsed: 0, leadSearchesLimit: 2 })
  assert.equal((await search('free')).status, 200)
  assert.equal((await quotaOf('free')).creditsUsed, 10)
  assert.equal((await generate('free')).status, 200)
  assert.equal((await quotaOf('free')).creditsUsed, 11)
  assert.equal((await generate('free', ['A', 'B', 'C'])).status, 200)
  const quota = await quotaOf('free')
  assert.deepEqual(quota, { planId: 'free', creditsUsed: 12, creditsLimit: 30, leadSearchesUsed: 1, leadSearchesLimit: 2 })

  const ui = shown(quota)
  assert.match(ui, /Krediter Free, engångskrediter/)
  assert.match(ui, /Krediter 18 kvar .*12 av 30 krediter använda/)
  assert.match(ui, /Leadsökningar 1 kvar .*1 av 2 sökningar använda/)
})

test('klienten kan inte aktivera en betalplan', async () => {
  const forged = `zoltra_quota=${encodeURIComponent(JSON.stringify({ planId: 'pro', creditsLimit: 1300 }))}`
  await authRoute.POST(request('/api/auth/update-user', { body: { plan_id: 'pro', name: 'x' }, cookie: cookies.pro }))
  const res = await quotaRoute.GET(request('/api/quota', { cookie: `${cookies.pro}; ${forged}` }))
  assert.equal((await res.json()).quota.planId, 'free')
  const { rows } = await pool.query<{ plan_id: string }>('SELECT plan_id FROM subscriptions WHERE user_id = $1', [ids.pro])
  assert.equal(rows[0].plan_id, 'free')
})

test('Pro: 1 300 krediter och 100 sökningar med simulerad verifierad abonnemangsstatus', async () => {
  plans.PLANS.pro.enabled = true
  await simulatePaid('pro', 'pro')
  assert.deepEqual(await quotaOf('pro'), { planId: 'pro', creditsUsed: 0, creditsLimit: 1300, leadSearchesUsed: 0, leadSearchesLimit: 100 })
  assert.equal((await search('pro')).status, 200)
  assert.equal((await generate('pro')).status, 200)
  assert.equal((await generate('pro', ['A'])).status, 200)
  const quota = await quotaOf('pro')
  assert.equal(quota.creditsUsed, 12)
  const ui = shown(quota)
  assert.match(ui, /Krediter Pro, förnyas varje betald period/)
  assert.match(ui, /Krediter 1 288 kvar .*12 av 1 300 krediter använda/)
  assert.match(ui, /Leadsökningar 99 kvar/)
})

test('Premium: 3 000 krediter och 200 sökningar med simulerad verifierad abonnemangsstatus', async () => {
  plans.PLANS.pro_max.enabled = true
  await simulatePaid('premium', 'pro_max')
  assert.deepEqual(await quotaOf('premium'), { planId: 'pro_max', creditsUsed: 0, creditsLimit: 3000, leadSearchesUsed: 0, leadSearchesLimit: 200 })
  assert.equal((await search('premium')).status, 200)
  assert.equal((await generate('premium')).status, 200)
  const quota = await quotaOf('premium')
  assert.equal(quota.creditsUsed, 11)
  assert.match(shown(quota), /Krediter Premium, .*Krediter 2 989 kvar .*11 av 3 000 krediter använda .*Leadsökningar 199 kvar/)
})

test('samtidiga anrop: aldrig fler än 2 sökningar eller 30 krediter på Free', async () => {
  const responses = await Promise.all(Array.from({ length: 8 }, () => search('samtidig')))
  assert.equal(responses.filter(r => r.status === 200).length, 2)
  assert.equal(responses.filter(r => r.status === 402).length, 6)

  const reservations = await Promise.all(Array.from({ length: 25 }, () => usage.reserveUsage(ids.samtidig, 'emailGeneration')))
  assert.equal(reservations.filter(r => r.ok).length, 10)
  const quota = await quotaOf('samtidig')
  assert.deepEqual(quota, { planId: 'free', creditsUsed: 30, creditsLimit: 30, leadSearchesUsed: 2, leadSearchesLimit: 2 })
  assert.match(shown(quota), /Dina krediter är slut\. Free-planens krediter är engångskrediter och fylls inte på\./)
})

test('återföring vid tekniska fel hos Google och AI', async () => {
  placesStatus = 500
  assert.equal((await search('isolerad')).status, 502)
  claude.respond(() => ({ status: 400 }))
  try {
    assert.equal((await generate('isolerad')).status, 500)
  } finally {
    claude.respond(prompt => ({ status: 200, text: prompt.includes('KANDIDATER') ? '{"ranking": [], "bestId": null}' : RESULT }))
  }
  assert.deepEqual(await quotaOf('isolerad'), { planId: 'free', creditsUsed: 0, creditsLimit: 30, leadSearchesUsed: 0, leadSearchesLimit: 2 })
})

test('kontona är isolerade från varandra', async () => {
  assert.equal((await quotaOf('isolerad')).creditsUsed, 0)
  assert.equal((await quotaOf('free')).creditsUsed, 12)
  assert.equal((await quotaOf('pro')).creditsUsed, 12)
  assert.equal((await quotaOf('premium')).creditsUsed, 11)
  assert.equal((await quotaOf('samtidig')).creditsUsed, 30)
})

test('historik och sparade leads lagras per konto i utvecklingsdatabasen', async () => {
  const historyRoute = load<typeof import('@/app/api/history/route')>('@/app/api/history/route')
  const leadsRoute = load<typeof import('@/app/api/leads/route')>('@/app/api/leads/route')
  const statsRoute = load<typeof import('@/app/api/stats/route')>('@/app/api/stats/route')

  const free = (await (await historyRoute.GET(request('/api/history', { cookie: cookies.free }))).json()).entries
  assert.equal(free.length, 2, 'två lyckade genereringar för Free-kontot')
  assert.deepEqual((await (await historyRoute.GET(request('/api/history', { cookie: cookies.isolerad }))).json()).entries, [])

  const saved = await leadsRoute.POST(request('/api/leads', { body: { name: 'Kafé Test', placeId: 'p1' }, cookie: cookies.free }))
  assert.equal(saved.status, 201)
  const stats = await (await statsRoute.GET(request('/api/stats', { cookie: cookies.free }))).json()
  assert.equal(stats.savedLeads, 1)
  assert.equal(stats.leadSearches, 1)
  assert.equal(stats.generations, 2)
  assert.equal((await quotaOf('free')).creditsUsed, 12, 'sparande kostar inga krediter')
})

test('inga riktiga externa anrop gjordes', () => {
  assert.ok(fetchCalls.every(url => url.includes('googleapis.com') || url.endsWith('.example/')))
})
