import { fetchCalls, sentEmails, resetFetchCalls } from './setup'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request, startTestDatabase, startMockClaude, load, createVerifiedUser } from './helpers'
import { isMockMode, isLiveTestMode } from '@/lib/mockMode'
import type * as CostCaps from '@/lib/costCaps'
import type * as AuthEmail from '@/lib/mail/authEmail'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as GenerateEmailRoute from '@/app/api/generate-email/route'
import type * as HistoryRoute from '@/app/api/history/route'
import type * as HistoryItemRoute from '@/app/api/history/[id]/route'
import type * as LeadsRoute from '@/app/api/leads/route'
import type * as StatsRoute from '@/app/api/stats/route'
import type * as QuotaRoute from '@/app/api/quota/route'

// Lokalt testläge: hela användarflödet utan Google, Claude eller riktiga mejl – och aldrig i produktion.

let stopDb: () => Promise<void>
let claude: Awaited<ReturnType<typeof startMockClaude>>
let authRoute: typeof AuthRoute
let session: string

const setEnv = (vars: Record<string, string | undefined>) => {
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k]
    else (process.env as Record<string, string>)[k] = v
  }
}

before(async () => {
  claude = await startMockClaude() // ska aldrig anropas i testläge
  stopDb = (await startTestDatabase()).stop
  authRoute = load('@/app/api/auth/[...all]/route')
  session = await createVerifiedUser(authRoute, 'testlage@example.se')
})
after(async () => {
  setEnv({ NODE_ENV: 'test', ZOLTRA_MOCK_EXTERNAL: undefined, ZOLTRA_LIVE_TEST: undefined, VERCEL: undefined })
  await stopDb()
  await claude.stop()
})

test('testläget kan bara aktiveras med next dev – aldrig i produktion eller på Vercel', () => {
  setEnv({ NODE_ENV: 'test', ZOLTRA_MOCK_EXTERNAL: '1', VERCEL: undefined })
  assert.equal(isMockMode(), false)
  setEnv({ NODE_ENV: 'production' })
  assert.equal(isMockMode(), false)
  setEnv({ NODE_ENV: 'development', VERCEL: '1' })
  assert.equal(isMockMode(), false)
  // next dev använder testdata som standard, även utan ZOLTRA_MOCK_EXTERNAL
  setEnv({ VERCEL: undefined, ZOLTRA_MOCK_EXTERNAL: undefined })
  assert.equal(isMockMode(), true)
  setEnv({ ZOLTRA_MOCK_EXTERNAL: '1' })
  assert.equal(isMockMode(), true)
})

test('riktiga API-anrop lokalt kräver ZOLTRA_LIVE_TEST=1 och får fasta, låga tak', () => {
  setEnv({ NODE_ENV: 'development', VERCEL: undefined, ZOLTRA_MOCK_EXTERNAL: undefined, ZOLTRA_LIVE_TEST: '1',
    ZOLTRA_CAP_PLACES_CALLS_PER_DAY: '99999', ZOLTRA_CAP_AI_CALLS_PER_DAY: '99999' })
  try {
    assert.equal(isLiveTestMode(), true)
    assert.equal(isMockMode(), false)
    const { costCaps } = load<typeof CostCaps>('@/lib/costCaps')
    assert.deepEqual(costCaps(), { placesCallsPerDay: 5, aiCallsPerDay: 3, userLeadSearchesPerDay: 2, userAiCallsPerDay: 3 })

    setEnv({ ZOLTRA_LIVE_TEST_AI_CALLS_PER_DAY: '20' })
    assert.equal(costCaps().aiCallsPerDay, 20)
    setEnv({ ZOLTRA_LIVE_TEST_AI_CALLS_PER_DAY: '100000' })
    assert.equal(costCaps().userAiCallsPerDay, 50, 'hårt maxtak')
    setEnv({ ZOLTRA_LIVE_TEST_AI_CALLS_PER_DAY: undefined })

    setEnv({ ZOLTRA_MOCK_EXTERNAL: '1' })
    assert.equal(isLiveTestMode(), false, 'ZOLTRA_MOCK_EXTERNAL=1 vinner')
    setEnv({ ZOLTRA_MOCK_EXTERNAL: undefined, VERCEL: '1' })
    assert.equal(isLiveTestMode(), false, 'aldrig på Vercel')
    setEnv({ VERCEL: undefined, NODE_ENV: 'production' })
    assert.equal(isLiveTestMode(), false, 'aldrig i produktionsbygge')
    assert.notDeepEqual(costCaps(), { placesCallsPerDay: 5, aiCallsPerDay: 3, userLeadSearchesPerDay: 2, userAiCallsPerDay: 3 })
  } finally {
    setEnv({ NODE_ENV: 'test', ZOLTRA_LIVE_TEST: undefined, ZOLTRA_CAP_PLACES_CALLS_PER_DAY: undefined, ZOLTRA_CAP_AI_CALLS_PER_DAY: undefined })
  }
})

test('testläget med riktiga API-anrop skickar aldrig riktiga mejl', async () => {
  setEnv({ NODE_ENV: 'development', VERCEL: undefined, ZOLTRA_LIVE_TEST: '1', RESEND_API_KEY: 'test-resend', AUTH_EMAIL_FROM: 'test@zoltra.se' })
  resetFetchCalls()
  try {
    await load<typeof AuthEmail>('@/lib/mail/authEmail').sendAuthEmail({ to: 'kund@example.se', subject: 'Test', text: 'Hej' })
    assert.equal(fetchCalls.length, 0)
  } finally {
    setEnv({ NODE_ENV: 'test', ZOLTRA_LIVE_TEST: undefined, RESEND_API_KEY: undefined, AUTH_EMAIL_FROM: undefined })
  }
})

test('hela flödet i testläge: krediter, leadsökning, mejlförslag, spara, historik och pipeline – utan externa anrop', async () => {
  setEnv({ NODE_ENV: 'development', ZOLTRA_MOCK_EXTERNAL: '1', VERCEL: undefined, GOOGLE_PLACES_API_KEY: undefined })
  resetFetchCalls()
  const emailsBefore = sentEmails.length
  const quota = async () => (await (await load<typeof QuotaRoute>('@/app/api/quota/route').GET(request('/api/quota', { cookie: session }))).json()).quota

  // Leadsökning: 10 krediter, testföretag
  const search = await load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST(request('/api/find-leads', {
    body: { leadIndustry: 'kafé, bageri', searchCity: 'Göteborg', searchRadiusKm: 25, companyName: 'Test AB', companyDescription: 'Kaffe', productService: 'Kaffe', targetAudience: 'Kaféer' },
    cookie: session,
  }))
  assert.equal(search.status, 200)
  const { leads } = await search.json()
  assert.equal(leads.length, 16)
  assert.match(leads[0].name, /\(testdata\)$/)
  assert.ok(leads.some((l: { email: string | null }) => l.email?.endsWith('.example')))
  assert.equal((await quota()).creditsUsed, 10)

  // Tre mejlförslag (1 kredit) och tre nya (1 kredit)
  const generateEmail = load<typeof GenerateEmailRoute>('@/app/api/generate-email/route').POST
  const body = {
    companyName: 'Test AB', companyDescription: 'Kaffe', productService: 'Kaffe', targetAudience: 'Kaféer', companyCity: 'Göteborg',
    prospectName: leads[0].name, prospectEmail: '', prospectWebsite: '', prospectIndustry: 'Kafé', prospectProblem: '',
    tone: 'Personlig', length: 'Kort', language: 'Svenska', cta: 'Boka möte',
  }
  const first = await (await generateEmail(request('/api/generate-email', { body, cookie: session }))).json()
  assert.equal(first.emails.length, 3)
  assert.equal(new Set(first.subjectLines).size, 3)
  const second = await (await generateEmail(request('/api/generate-email', { body: { ...body, previousSubjects: first.subjectLines }, cookie: session }))).json()
  assert.ok(second.subjectLines.every((s: string) => s.includes('(nya)')))
  assert.equal((await quota()).creditsUsed, 12)

  // Spara valt mejl (gratis) och se det i historiken
  const saved = await load<typeof HistoryItemRoute>('@/app/api/history/[id]/route').PUT(
    request(`/api/history/${second.historyId}`, { method: 'PUT', body: { index: 0, subject: 'Redigerat', body: 'Min text' }, cookie: session }),
    { params: Promise.resolve({ id: second.historyId }) }
  )
  assert.equal(saved.status, 200)
  const { entries } = await (await load<typeof HistoryRoute>('@/app/api/history/route').GET(request('/api/history', { cookie: session }))).json()
  assert.equal(entries.length, 2)
  assert.equal(entries[0].selected.subject, 'Redigerat')

  // Spara lead (gratis) och se det i pipeline och statistik
  const leadsRoute = load<typeof LeadsRoute>('@/app/api/leads/route')
  assert.equal((await leadsRoute.POST(request('/api/leads', { body: { name: leads[0].name, placeId: leads[0].id }, cookie: session }))).status, 201)
  assert.equal((await (await leadsRoute.GET(request('/api/leads', { cookie: session }))).json()).leads.length, 1)
  const stats = await (await load<typeof StatsRoute>('@/app/api/stats/route').GET(request('/api/stats', { cookie: session }))).json()
  assert.equal(stats.savedLeads, 1)
  assert.equal(stats.generations, 2)
  assert.equal((await quota()).creditsUsed, 12, 'sparande kostar inga krediter')

  // Registrering i testläge: verifieringslänken skickas aldrig via Resend
  await authRoute.POST(request('/api/auth/sign-up/email', { body: { email: 'ny-i-testlage@example.se', password: 'säkert-lösenord-123', name: '' } }))

  assert.equal(fetchCalls.length, 0, 'inga Google- eller webbplatsanrop')
  assert.equal(claude.prompts.length, 0, 'inga Claude-anrop')
  assert.equal(sentEmails.length, emailsBefore, 'inga mejl via Resend')
})

test('med produktionsinställningar används aldrig testdata – även om flaggan är satt', async () => {
  setEnv({ NODE_ENV: 'production', ZOLTRA_MOCK_EXTERNAL: '1', GOOGLE_PLACES_API_KEY: undefined })
  const res = await load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST(request('/api/find-leads', {
    body: { leadIndustry: 'kafé', searchCity: 'Göteborg' }, cookie: session,
  }))
  assert.equal(res.status, 400)
  assert.equal((await res.json()).error, 'Google Places API-nyckel saknas.')
})

test('lokal testinkorg: visar mejl i testläge men finns inte med produktionsinställningar', async () => {
  const devMail = load<typeof import('@/app/api/dev/mejl/route')>('@/app/api/dev/mejl/route')
  setEnv({ NODE_ENV: 'development', ZOLTRA_MOCK_EXTERNAL: '1', VERCEL: undefined })
  await authRoute.POST(request('/api/auth/sign-up/email', { body: { email: 'inkorg@example.se', password: 'säkert-lösenord-123', name: '' } }))
  const { emails } = await (await devMail.GET()).json()
  assert.ok(emails.some((m: { to: string; text: string }) => m.to === 'inkorg@example.se' && m.text.includes('/api/auth/verify-email')))

  setEnv({ NODE_ENV: 'production' })
  assert.equal((await devMail.GET()).status, 404)
  setEnv({ NODE_ENV: 'development', VERCEL: '1' })
  assert.equal((await devMail.GET()).status, 404)
})

test('testdata (mock) loggas som mock och kostar aldrig något', async () => {
  const { costMode, estimateUsd } = load<typeof import('@/lib/apiCosts')>('@/lib/apiCosts')
  setEnv({ NODE_ENV: 'development', VERCEL: undefined, ZOLTRA_MOCK_EXTERNAL: '1', ZOLTRA_LIVE_TEST: undefined })
  try {
    assert.equal(costMode(), 'mock')
    assert.equal(estimateUsd({ item: 'google:places-text-search', calls: 5 }, 'mock'), 0)
    setEnv({ ZOLTRA_MOCK_EXTERNAL: undefined, ZOLTRA_LIVE_TEST: '1' })
    assert.equal(costMode(), 'live_test')
    setEnv({ NODE_ENV: 'production', ZOLTRA_LIVE_TEST: undefined })
    assert.equal(costMode(), 'production')
    assert.equal(estimateUsd({ item: 'google:places-text-search', calls: 5 }, 'production'), 0.175)
  } finally {
    setEnv({ NODE_ENV: 'test', ZOLTRA_MOCK_EXTERNAL: undefined, ZOLTRA_LIVE_TEST: undefined })
  }
})
