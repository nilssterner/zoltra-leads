import { fetchCalls, mockFetch, resetFetchCalls } from './setup'
import { replaceTerm, defaultExcludedSni } from '@/lib/newSearch'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { request, startTestDatabase, startMockClaude, load, createVerifiedUser, PROJECT_ROOT, BASE, type TestDb } from './helpers'
import { readFileSync } from 'fs'
import { NextRequest } from 'next/server'
import path from 'path'
import { mockScbResponse } from '@/lib/mock/scb'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as LeadsRoute from '@/app/api/leads/route'
import type * as LeadItemRoute from '@/app/api/leads/[id]/route'
import type * as ExportRoute from '@/app/api/account/export/route'
import type * as GenerateEmailRoute from '@/app/api/generate-email/route'
import type * as Scb from '@/lib/leads/scb'
import type * as Sources from '@/lib/leads/sources'
import type * as BranchesRoute from '@/app/api/find-leads/branches/route'
import type * as ContactRoute from '@/app/api/find-leads/contact/route'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import LeadCard from '@/components/LeadCard'
import BranchPreview, { unresolvedTerms } from '@/components/BranchPreview'
import { findSelectedLead, buildLeadContext, enrichedAfterSave, prospectIndustryFor } from '@/lib/leads/selection'
import type * as ScbSearch from '@/lib/leads/scbSearch'
import type { LeadResult } from '@/lib/types'
import { websiteFromEmail, pageMatchesCompany, extractPhone, verifiedWebsite, websitesFromName, robotsAllows, clearRobotsCache, scbAttributeMatch, websiteWithinBudget, extractEmail, extractEmails, contactLinks } from '@/lib/leads/websiteContact'
import { emailRole, bestEmail } from '@/lib/leads/emailRole'
import { setResolverForTests } from '@/lib/safeFetch'
import { contactRetryDelayMs } from '@/lib/leads/contactRetry'
import { isPlaceOnlyName, isMissingCompanyName, MISSING_COMPANY_NAME } from '@/lib/leads/companyName'
import { buildSalesEmailPrompt } from '@/lib/buildSalesEmailPrompt'
import { EXAMPLE_DATA } from '@/lib/exampleData'
import { savedLeadPayload } from '@/lib/leads/selection'
import { issueContactGrant } from '@/lib/leads/contactGrant'

// SCB:s företagsregister som alternativ leadkälla: mockade SCB-svar i API v1-format, inga riktiga anrop.

const SCB = 'https://apiafr.scb.se/v1'
let db: TestDb
let stopDb: () => Promise<void>
let claude: Awaited<ReturnType<typeof startMockClaude>>
let authRoute: typeof AuthRoute
let findLeads: typeof FindLeadsRoute.POST
let scb: typeof Scb
let sources: typeof Sources
const scbHeaders: string[] = []
let override: ((path: string) => Response | undefined | Promise<Response>) | null = null
// Företagens egna webbplatser i testerna (ingen riktig nätverkstrafik)
const WEBSITES: Record<string, string> = {
  'https://hamnen.example/': '<footer>Restaurang Hamnen AB · Org.nr 556000-0001 · <a href="tel:031-999 99 99">Ring oss</a></footer>',
  'https://kvarnen.example/': '<h1>Café Kvarnen</h1><a href="tel:+46 31 123 45 67">Ring</a> <a href="mailto:boka@kvarnen.example">Mejla</a>',
  'https://telefonsparr.example/': '<p>Bistro Telefonspärr</p><a href="tel:031-555 55 55">Ring</a>',
}

// "caféverksamhet" saknar synonymlista och matchas mot testdatans klartext (kod 56301)
// Två fritextord (testdatans koder 56110 och 56301): båda förvalda eftersom ingen kontrollerad synonym finns med
const SEARCH = { leadIndustry: 'restaurangverksamhet, caféverksamhet', searchCity: 'Göteborg', searchRadiusKm: 25 }
const params = (id: string) => ({ params: Promise.resolve({ id }) })
// Kontaktrutten kräver behörighet från en egen sökning; testerna av uppslagslogiken utfärdar den direkt
const CONTACT_TEST_IDS = ['scb:1001', 'scb:1002', 'scb:1003', 'scb:1004', 'scb:1005', 'scb:1007', 'scb:1201', 'scb:9999']
const grantFor = async (email: string) => issueContactGrant(
  (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0].id, CONTACT_TEST_IDS)

before(async () => {
  claude = await startMockClaude()
  const started = await startTestDatabase()
  db = started.db
  stopDb = started.stop
  Object.assign(process.env, { SCB_API_KEY: 'test-scb-nyckel', ZOLTRA_SCB_MIN_INTERVAL_MS: '0', ZOLTRA_LEAD_SOURCE: 'scb' })
  authRoute = load('@/app/api/auth/[...all]/route')
  findLeads = load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST
  scb = load('@/lib/leads/scb')
  sources = load('@/lib/leads/sources')
})
after(async () => {
  for (const key of ['SCB_API_KEY', 'ZOLTRA_SCB_MIN_INTERVAL_MS', 'ZOLTRA_LEAD_SOURCE']) delete process.env[key]
  mockFetch(null)
  await stopDb()
  await claude.stop()
})
beforeEach(() => {
  resetFetchCalls()
  scbHeaders.length = 0
  override = null
  scb.clearScbCache()
  clearRobotsCache()
  process.env.SCB_API_KEY = 'test-scb-nyckel'
  mockFetch((url, init) => {
    if (WEBSITES[url] !== undefined) return new Response(WEBSITES[url], { headers: { 'content-type': 'text/html' } })
    if (!url.startsWith(SCB)) return undefined
    scbHeaders.push(new Headers(init?.headers).get('x-api-key') ?? '')
    const path = url.slice(SCB.length)
    return override?.(path) ?? mockScbResponse(path)
  })
})

async function usageOf(email: string): Promise<{ credits: number; searches: number }> {
  const { rows } = await db.query<{ c: number; l: number }>(
    `SELECT COALESCE(SUM(u.credits_used), 0)::int AS c, COALESCE(SUM(u.leads_used), 0)::int AS l FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = $1`, [email]
  )
  return { credits: rows[0].c, searches: rows[0].l }
}

async function creditsUsed(email: string): Promise<number> {
  const { rows } = await db.query<{ c: number }>(
    `SELECT COALESCE(SUM(u.credits_used), 0)::int AS c FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = $1`, [email]
  )
  return rows[0].c
}

test('leadkällan måste anges uttryckligen: scb eller google_places, annars ingen källa', () => {
  try {
    for (const value of [undefined, '', '   ', 'okänd', 'Google', 'SCB']) {
      if (value === undefined) delete process.env.ZOLTRA_LEAD_SOURCE
      else process.env.ZOLTRA_LEAD_SOURCE = value
      assert.equal(sources.activeLeadSource(), null, `värdet ${JSON.stringify(value)} ska inte välja någon källa`)
    }
    process.env.ZOLTRA_LEAD_SOURCE = 'scb'
    assert.equal(sources.activeLeadSource(), 'scb')
    process.env.ZOLTRA_LEAD_SOURCE = ' scb '
    assert.equal(sources.activeLeadSource(), 'scb')
    process.env.ZOLTRA_LEAD_SOURCE = 'google_places'
    assert.equal(sources.activeLeadSource(), 'google_places')
  } finally {
    process.env.ZOLTRA_LEAD_SOURCE = 'scb'
  }
  // Äldre sparade leads utan källa räknas som Google Places
  assert.equal(sources.sourcePolicy(null).id, 'google_places')
  assert.equal(sources.SOURCE_POLICIES.scb.licenseStatus, 'muntligt_godkand', 'muntligt godkännande enligt ägaren – inte bekräftat')
})

test('saknad eller ogiltig leadkälla: tydligt 503 före kreditreservation, inga externa anrop och ingen intern information', async () => {
  const email = 'scb-ingen-kalla@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const branches = load<typeof BranchesRoute>('@/app/api/find-leads/branches/route').GET
  const original = console.error
  const logged: unknown[][] = []
  console.error = (...args: unknown[]) => { logged.push(args) }
  try {
    for (const value of [undefined, '', 'google', 'okänd']) {
      if (value === undefined) delete process.env.ZOLTRA_LEAD_SOURCE
      else process.env.ZOLTRA_LEAD_SOURCE = value
      resetFetchCalls()
      const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
      assert.equal(res.status, 503)
      const data = await res.json()
      assert.equal(data.error, sources.LEAD_SOURCE_NOT_CONFIGURED)
      assert.deepEqual(data.leads, [])
      assert.equal(data.quota, undefined)
      const pre = await branches(request('/api/find-leads/branches?q=restaurang', { cookie }))
      assert.equal(pre.status, 503)
      const preData = await pre.json()
      assert.equal(preData.error, sources.LEAD_SOURCE_NOT_CONFIGURED)
      assert.equal(preData.source, undefined, 'ingen källa ska antas i förhandsvisningen')
      // Inget anrop till SCB, Google eller AI
      assert.deepEqual(fetchCalls, [])
      // Beskedet avslöjar varken variabelnamn, nycklar eller källor
      for (const body of [JSON.stringify(data), JSON.stringify(preData)]) {
        for (const secret of ['ZOLTRA_LEAD_SOURCE', 'SCB_API_KEY', 'test-scb-nyckel', 'GOOGLE', 'google_places']) {
          assert.ok(!body.includes(secret), `svaret innehåller ${secret}`)
        }
      }
    }
  } finally {
    console.error = original
    process.env.ZOLTRA_LEAD_SOURCE = 'scb'
  }
  // Inga krediter eller leadsökningar reserverade
  assert.deepEqual(await usageOf(email), { credits: 0, searches: 0 })
  // Serverloggen anger orsaken, utan värden
  assert.ok(logged.some(args => String(args[0]).includes('ZOLTRA_LEAD_SOURCE saknas eller är ogiltig')))
  // Med källan på plats fungerar sökningen och debiteras som vanligt
  const ok = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
  assert.equal(ok.status, 200)
  assert.equal((await usageOf(email)).credits, 10)
})

test('uttryckligen konfigurerad Google Places används fortfarande', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-google-kalla@example.se')
  const branches = load<typeof BranchesRoute>('@/app/api/find-leads/branches/route').GET
  try {
    process.env.ZOLTRA_LEAD_SOURCE = 'google_places'
    const pre = await branches(request('/api/find-leads/branches?q=restaurang', { cookie }))
    assert.equal(pre.status, 200)
    assert.deepEqual(await pre.json(), { source: 'google_places', branches: [] })
  } finally {
    process.env.ZOLTRA_LEAD_SOURCE = 'scb'
  }
})

test('SCB-sökning: bransch och kommun, paginering, dubbletter, spärrar och saknade fält – 10 krediter', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-sok@example.se')
  const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
  assert.equal(res.status, 200)
  const data = await res.json()
  type Lead = { id: string; name: string; phone: string; email: string | null; website: string; sourceId: string; source: string; address: string; matchReason: string | null; industry: string | null; sizeClass: string | null; contactStatus: string; isBestMatch: boolean }
  const leads = data.leads as Lead[]
  const byName = (n: string) => leads.find(l => l.name.startsWith(n))!
  // Ingen relevansbedömning för SCB – därför ingen "bästa matchning" (bara sortering)
  assert.ok(leads.every(l => l.isBestMatch === false))

  // Restaurang + café i Göteborg; livsmedelshandel, enskild firma och reklamspärrad tas bort; dubbletten 1001 en gång
  assert.deepEqual(leads.map(l => l.id).sort(), ['scb:1001', 'scb:1002', 'scb:1005', 'scb:1007'])
  assert.equal(leads[0].id, 'scb:1001', 'störst storleksklass först')
  assert.ok(leads.every(l => l.sourceId === 'scb' && l.source === 'SCB:s företagsregister' && l.website === ''))
  assert.ok(!leads.some(l => /Anna Andersson|Reklamspärrad|Livs/.test(l.name)))

  const hamnen = byName('Restaurang Hamnen')
  assert.equal(hamnen.address, 'Testgatan 1, 411 01 Göteborg')
  // Registrerad bransch och storleksklass är verifierade uppgifter – inte en AI-bedömning
  assert.equal(hamnen.industry, 'Restaurangverksamhet (testdata)')
  assert.equal(hamnen.sizeClass, '20-49 anställda (testdata)')
  assert.equal(hamnen.matchReason, null)
  // Kontaktuppgifter hämtas först efter att resultatet visats (inga detaljanrop i sökningen)
  assert.ok(leads.every(l => l.contactStatus === 'pending' && l.phone === '' && l.email === null))
  assert.ok(!fetchCalls.some(u => u.endsWith('/full')), 'inga detaljanrop under sökningen')
  assert.equal(data.sourceUpdatedAt, '2026-10-28T03:03:47Z')
  // Saknad benämning hämtas från juridisk enhet
  assert.equal(leads.find(l => l.id === 'scb:1007')!.name, 'Namnlösa Restaurangen AB (testdata)')

  assert.equal(await creditsUsed('scb-sok@example.se'), 10)
  // Bara SCB anropas, alltid med nyckeln i headern – aldrig Google eller Claude
  assert.ok(fetchCalls.length > 0 && fetchCalls.every(u => u.startsWith(SCB)))
  assert.ok(fetchCalls.some(u => u.includes('cursorId=2')), 'andra sidan hämtas')
  assert.ok(scbHeaders.every(h => h === 'test-scb-nyckel'))
  assert.equal(claude.prompts.length, 0)
  assert.ok(!JSON.stringify(data).includes('test-scb-nyckel'), 'nyckeln lämnar aldrig servern')
})

test('SCB-sökning: tomt resultat återförs; okänd kommun eller bransch kostar inget', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-tom@example.se')
  const empty = await findLeads(request('/api/find-leads', { body: { ...SEARCH, searchCity: 'Stockholm' }, cookie }))
  assert.equal(empty.status, 200)
  const data = await empty.json()
  assert.deepEqual(data.leads, [])
  assert.match(data.message, /Inga arbetsställen hittades i Stockholm kommun/)
  assert.equal(await creditsUsed('scb-tom@example.se'), 0, '0 resultat: krediterna återförs')

  const city = await findLeads(request('/api/find-leads', { body: { ...SEARCH, searchCity: 'Atlantis' }, cookie }))
  assert.equal(city.status, 400)
  assert.match((await city.json()).error, /Kunde inte hitta kommunen "Atlantis"/)
  const industry = await findLeads(request('/api/find-leads', { body: { ...SEARCH, leadIndustry: 'rymdfärjor' }, cookie }))
  assert.equal(industry.status, 400)
  // Flera kommuner i sökfältet: begripligt fel före debitering och före SCB-anropet
  const calls = fetchCalls.length
  for (const searchCity of ['Falköping och Kungälv', 'Falköping, Kungälv']) {
    const many = await findLeads(request('/api/find-leads', { body: { ...SEARCH, searchCity }, cookie }))
    assert.equal(many.status, 400, searchCity)
    assert.match((await many.json()).error, /en kommun i taget/, searchCity)
  }
  assert.equal(fetchCalls.length, calls, 'inga SCB-anrop för flera kommuner')
  assert.equal(await creditsUsed('scb-tom@example.se'), 0)
})

test('SCB-fel (429, 401, 500, saknad nyckel) ger 503 och krediterna återförs', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-fel@example.se')
  for (const status of [429, 401, 500]) {
    scb.clearScbCache()
    override = path => (path.startsWith('/arbetsstallen/kommun/1480?') ? new Response('{}', { status, headers: { 'Retry-After': '1' } }) : undefined)
    const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
    assert.equal(res.status, 503, `SCB ${status}`)
    assert.match((await res.json()).error, status === 429 ? /SCB begränsar antalet anrop just nu/ : /SCB:s företagsregister svarar inte/)
    assert.equal(await creditsUsed('scb-fel@example.se'), 0, `återfört efter ${status}`)
    await new Promise(resolve => setTimeout(resolve, 300))
  }

  scb.clearScbCache()
  override = null
  resetFetchCalls()
  delete process.env.SCB_API_KEY
  const noKey = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
  assert.equal(noKey.status, 503)
  assert.equal(fetchCalls.length, 0)
  assert.equal(await creditsUsed('scb-fel@example.se'), 0)
})

// ─── 429 från SCB: gemensam paus och högst ett nytt försök ─────────────────
const LIST_1480 = '/arbetsstallen/kommun/1480?'
const RATE_LIMITED = 'SCB begränsar antalet anrop just nu. Försök igen senare. Inga krediter eller leadsökningar har dragits.'
const limitedResponse = (retryAfter?: string) => new Response(JSON.stringify({ title: 'Too Many Requests' }), { status: 429, headers: retryAfter ? { 'Retry-After': retryAfter } : {} })
const quiet = async <T>(work: () => Promise<T>): Promise<T> => {
  const [error, warn] = [console.error, console.warn]
  console.error = () => {}; console.warn = () => {}
  try { return await work() } finally { console.error = error; console.warn = warn }
}
const resetScbSlot = () => db.query(`UPDATE api_rate_limits SET window_start = clock_timestamp() - interval '1 minute' WHERE key = 'scb:slot'`)

test('429: väntetid för det enda nya försöket – kort Retry-After, saknad, lång och utanför en sökning', () => {
  const now = 1_000_000
  const far = now + 100_000
  assert.equal(scb.rateLimitRetryDelayMs(2, far, now), 2000)
  assert.equal(scb.rateLimitRetryDelayMs(null, far, now), 5000, 'utan Retry-After: försiktiga 5 s')
  assert.equal(scb.rateLimitRetryDelayMs(9, far, now), null, 'längre än kön tillåter: inget nytt försök')
  assert.equal(scb.rateLimitRetryDelayMs(120, far, now), null)
  assert.equal(scb.rateLimitRetryDelayMs(2, undefined, now), null, 'utanför en sökning (t.ex. kontaktuppslag): inget nytt försök')
  assert.equal(scb.rateLimitRetryDelayMs(5, now + 10_000, now), null, 'ryms inte inom sökningens tidsgräns')
})

test('429 med kort Retry-After: ett nytt försök efter väntan, sökningen lyckas och debiteras som vanligt', async () => {
  scb.clearScbCache()
  const cookie = await createVerifiedUser(authRoute, 'scb-429-kort@example.se')
  const times: number[] = []
  override = path => {
    // Bara första sidan (följande sidor har cursorId)
    if (!path.startsWith(LIST_1480) || path.includes('cursorId')) return undefined
    times.push(Date.now())
    return times.length === 1 ? limitedResponse('1') : undefined
  }
  const res = await quiet(() => findLeads(request('/api/find-leads', { body: SEARCH, cookie })))
  assert.equal(res.status, 200)
  assert.ok((await res.json()).leads.length > 0)
  assert.equal(times.length, 2, 'exakt ett nytt försök')
  assert.ok(times[1] - times[0] >= 950, `väntade ${times[1] - times[0]} ms`)
  assert.deepEqual(await usageOf('scb-429-kort@example.se'), { credits: 10, searches: 1 })
  override = null
})

test('429 som består: högst ett nytt försök, tydligt besked och krediter och sökkvot återförda', async () => {
  scb.clearScbCache()
  const cookie = await createVerifiedUser(authRoute, 'scb-429-kvar@example.se')
  let calls = 0
  override = path => (path.startsWith(LIST_1480) ? (calls++, limitedResponse('1')) : undefined)
  const res = await quiet(() => findLeads(request('/api/find-leads', { body: SEARCH, cookie })))
  assert.equal(res.status, 503)
  assert.equal((await res.json()).error, RATE_LIMITED)
  assert.equal(calls, 2, 'första anropet och ett nytt försök, inga fler')
  assert.deepEqual(await usageOf('scb-429-kvar@example.se'), { credits: 0, searches: 0 })
  override = null
})

test('429 med lång Retry-After: inget nytt försök, besked och inga krediter dragna', async () => {
  scb.clearScbCache()
  const cookie = await createVerifiedUser(authRoute, 'scb-429-lang@example.se')
  let calls = 0
  override = path => (path.startsWith(LIST_1480) ? (calls++, limitedResponse('120')) : undefined)
  const started = Date.now()
  const res = await quiet(() => findLeads(request('/api/find-leads', { body: SEARCH, cookie })))
  assert.equal(res.status, 503)
  assert.equal((await res.json()).error, RATE_LIMITED)
  assert.equal(calls, 1, 'inget nytt försök före Retry-After')
  assert.ok(Date.now() - started < 5000, 'ingen väntan på ett försök som ändå inte görs')
  assert.deepEqual(await usageOf('scb-429-lang@example.se'), { credits: 0, searches: 0 })
  override = null
  scb.clearScbCache()
})

test('429 utan Retry-After: ett nytt försök efter cirka 5 s', async () => {
  scb.clearScbCache()
  const times: number[] = []
  override = path => (path === '/arbetsstallen/kommun/1480/count' ? (times.push(Date.now()), times.length === 1 ? limitedResponse() : undefined) : undefined)
  await quiet(() => scb.runWithScbDeadline(Date.now() + 100_000, () => scb.scbGet('/arbetsstallen/kommun/1480/count')))
  assert.equal(times.length, 2)
  assert.ok(times[1] - times[0] >= 4900, `väntade ${times[1] - times[0]} ms`)
  override = null
})

test('429: gemensam paus i databasen – en annan serverinstans väntar, och vid lång paus anropas SCB inte alls', async () => {
  process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '220'
  try {
    scb.clearScbCache()
    await resetScbSlot()
    const times: number[] = []
    override = path => {
      if (path === '/arbetsstallen/1001/full') return limitedResponse('2')
      if (path === '/arbetsstallen/kommun/1480/count') times.push(Date.now())
      return undefined
    }
    // Utanför en sökning: inget nytt försök, men pausen sparas
    const limitedAt = Date.now()
    await assert.rejects(quiet(() => scb.scbGet('/arbetsstallen/1001/full')), (err: InstanceType<typeof scb.ScbError>) => err.status === 429 && err.retryAfterSec === 2)
    // "En annan instans": den lokala kön nollställs, bara databasen är gemensam
    scb.clearScbCache()
    await scb.scbGet('/arbetsstallen/kommun/1480/count')
    assert.ok(times[0] - limitedAt >= 1900, `nästa anrop efter ${times[0] - limitedAt} ms`)

    // Lång paus: andra anrop avbryts i Zoltras kö utan att SCB anropas
    override = path => (path === '/arbetsstallen/1001/full' ? limitedResponse('60') : undefined)
    await assert.rejects(quiet(() => scb.scbGet('/arbetsstallen/1001/full')))
    scb.clearScbCache()
    resetFetchCalls()
    await assert.rejects(quiet(() => scb.scbGet('/arbetsstallen/kommun/1480/count')), (err: InstanceType<typeof scb.ScbError>) => scb.scbErrorKind(err) === 'throttled')
    assert.ok(!fetchCalls.some(u => u.startsWith(SCB)), 'inget SCB-anrop under pausen')
  } finally {
    await resetScbSlot()
    scb.clearScbCache()
    override = null
    process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '0'
  }
})

test('429 för flera samtidiga anrop: de nya försöken sprids ut i kön och görs inte samtidigt', async () => {
  process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '220'
  try {
    scb.clearScbCache()
    await resetScbSlot()
    const seen = new Map<string, number[]>()
    override = path => {
      if (!path.endsWith('/count')) return undefined
      const list = seen.get(path) ?? []
      list.push(Date.now())
      seen.set(path, list)
      return list.length === 1 ? limitedResponse('1') : undefined
    }
    const paths = ['/arbetsstallen/kommun/1480/count', '/arbetsstallen/kommun/1481/count', '/arbetsstallen/kommun/1482/count']
    await quiet(() => scb.runWithScbDeadline(Date.now() + 100_000, () => Promise.all(paths.map(p => scb.scbGet(p)))))
    const retries = paths.map(p => seen.get(p)!).map(t => { assert.equal(t.length, 2, 'högst ett nytt försök per anrop'); return t[1] }).sort((a, b) => a - b)
    for (let i = 1; i < retries.length; i++) assert.ok(retries[i] - retries[i - 1] >= 250, `nya försök ${retries[i] - retries[i - 1]} ms isär`)
  } finally {
    await resetScbSlot()
    scb.clearScbCache()
    override = null
    process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '0'
  }
})

test('429 med misslyckad återföring: inget löfte om krediterna, felet loggas', async () => {
  scb.clearScbCache()
  const email = 'scb-429-aterforing@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  override = path => path.startsWith(LIST_1480)
    ? db.query('DELETE FROM usage_counters WHERE user_id = (SELECT id FROM users WHERE email = $1)', [email]).then(() => limitedResponse('120'))
    : undefined
  const logged: string[] = []
  const [error, warn] = [console.error, console.warn]
  console.error = (...args: unknown[]) => { logged.push(args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')) }
  console.warn = (...args: unknown[]) => { logged.push(args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')) }
  try {
    const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
    assert.equal(res.status, 503)
    const body = await res.json()
    assert.equal(body.error, 'SCB begränsar antalet anrop just nu. Försök igen senare. Krediterna kunde inte återföras automatiskt. Kontakta oss så rättar vi det.')
    assert.doesNotMatch(body.error, /Inga krediter/)
  } finally {
    console.error = error
    console.warn = warn
    override = null
    scb.clearScbCache()
  }
  assert.ok(logged.some(l => l.includes('SCB begränsade anropen: krediterna kunde inte återföras')))
  // Loggen har status, feltyp och Retry-After, men ingen nyckel
  assert.ok(logged.some(l => l.includes('"status":429') && l.includes('"kind":"rate_limited"') && l.includes('"retryAfterSec":120')))
  assert.ok(!logged.some(l => l.includes('test-scb-nyckel')), 'nyckeln loggas aldrig')
})

test('sparade SCB-leads får källa, syns bara för ägaren och följer källans policy vid export', async () => {
  const leadsRoute = load<typeof LeadsRoute>('@/app/api/leads/route')
  const anna = await createVerifiedUser(authRoute, 'scb-anna@example.se')
  const bo = await createVerifiedUser(authRoute, 'scb-bo@example.se')
  const save = await leadsRoute.POST(request('/api/leads', {
    body: { name: 'Restaurang Hamnen (testdata)', email: 'info@hamnen.example', placeId: 'scb:1001', address: 'Testgatan 1', source: 'scb' },
    cookie: anna,
  }))
  assert.equal(save.status, 201)
  const saved = (await save.json()).lead
  assert.equal(saved.source, 'scb')
  assert.equal(saved.place_id, 'scb:1001')

  // Kontoisolering
  assert.deepEqual((await (await leadsRoute.GET(request('/api/leads', { cookie: bo }))).json()).leads, [])
  await load<typeof LeadItemRoute>('@/app/api/leads/[id]/route').DELETE(request(`/api/leads/${saved.id}`, { method: 'DELETE', cookie: bo }), params(saved.id))
  assert.equal((await db.query('SELECT 1 FROM lead_contacts WHERE id = $1', [saved.id])).rows.length, 1)

  const exportData = async () => (await (await load<typeof ExportRoute>('@/app/api/account/export/route').POST(
    request('/api/account/export', { body: { password: 'säkert-lösenord-123' }, cookie: anna })
  )).json()).savedLeads as { source: string; source_attribution?: string }[]
  // Standard: SCB har inte godkänt export – registeruppgifterna utelämnas, kundens egna uppgifter exporteras
  assert.equal(sources.SOURCE_POLICIES.scb.export, false)
  const own = (await exportData()) as unknown as Record<string, unknown>[]
  assert.deepEqual(own.map(l => [l.source, l.name, l.email, l.phone, l.address, l.place_id, l.registry_data, l.source_attribution]),
    [['scb', '', '', '', '', null, 'ej exporterad (källans villkor)', undefined]])
  assert.ok('status' in own[0] && 'notes' in own[0], 'status och anteckningar ingår')
  // Med exporträtt: källa och egen bearbetning per rad, och reklamspärrar nämns i exporten (SCB:s villkor)
  sources.SOURCE_POLICIES.scb.export = true
  assert.deepEqual((await exportData()).map(l => l.source), ['scb'])
  // SCB:s villkor: källa och egen bearbetning anges per rad, och reklamspärrar nämns i exporten
  assert.deepEqual((await exportData()).map(l => l.source_attribution), ['Källa: SCB:s allmänna företagsregister. Egen bearbetning av Zoltra.'])
  const notice = (await (await load<typeof ExportRoute>('@/app/api/account/export/route').POST(
    request('/api/account/export', { body: { password: 'säkert-lösenord-123' }, cookie: anna })
  )).json()).scbNotice as string
  assert.match(notice, /Reklamspärrar kan ha registrerats hos SCB efter att uppgifterna hämtades/)
  assert.equal(sources.sourcePolicy('scb').attribution, sources.SCB_ATTRIBUTION)
  assert.equal(sources.scbAttribution('google_places'), undefined, 'Google Places-flödet är oförändrat')

  // Policyn styr: utan exporträtt utelämnas registeruppgifterna, utan lagringsrätt nekas sparandet
  const policy = sources.SOURCE_POLICIES.scb
  try {
    policy.export = false
    assert.deepEqual((await exportData()).map(l => (l as unknown as { name: string }).name), [''])
    policy.store = false
    const denied = await leadsRoute.POST(request('/api/leads', { body: { name: 'X', placeId: 'scb:1002', source: 'scb' }, cookie: anna }))
    assert.equal(denied.status, 403)
  } finally {
    policy.export = false
    policy.store = true
  }
})

test('källans AI-policy styr om leadkontext skickas till mejlgeneratorn; krediter som tidigare', async () => {
  const generate = load<typeof GenerateEmailRoute>('@/app/api/generate-email/route').POST
  const cookie = await createVerifiedUser(authRoute, 'scb-ai@example.se')
  claude.respond(() => ({ status: 200, text: JSON.stringify({
    customerAnalysis: 'Analys.', linkedinMessage: 'Hej.', followUpEmail: 'Uppföljning.',
    emails: [{ subject: 'A', body: 'Ett' }, { subject: 'B', body: 'Två' }, { subject: 'C', body: 'Tre' }],
  }) }))
  const body = {
    companyName: 'Test AB', companyDescription: 'Kaffe', prospectName: 'Restaurang Hamnen (testdata)',
    tone: 'Professionell', length: 'Kort', language: 'Svenska', cta: 'Boka möte',
    leadContext: '- SCB-KONTEXT Testgatan 1', leadSource: 'scb',
  }
  // SCB:s policy tillåter inte extern AI: kontexten skickas inte (SCB-läget har egna tester i email-generator.test.ts)
  const policy = sources.SOURCE_POLICIES.scb
  assert.equal(policy.ai, false)
  assert.equal((await generate(request('/api/generate-email', { body, cookie }))).status, 200)
  assert.ok(!claude.prompts.at(-1)!.includes('SCB-KONTEXT'))
  // SCB-läget (ZOLTRA_LEAD_SOURCE=scb): servern ignorerar klientens kontext och mottagarens namn även om policyn
  // skulle ändras – klienten kan inte kringgå det
  try {
    policy.ai = true
    assert.equal((await generate(request('/api/generate-email', { body, cookie }))).status, 200)
    const prompt = claude.prompts.at(-1)!
    assert.ok(!prompt.includes('SCB-KONTEXT') && !prompt.includes('Restaurang Hamnen'))
    assert.match(prompt, /- Company: \{\{FÖRETAG\}\}/)
  } finally {
    policy.ai = false
  }
  assert.equal(await creditsUsed('scb-ai@example.se'), 2)
})

test('spärrkoder: bara kod 1 tillåter; 2, 3, null, saknat och okänt värde spärrar (verifierat 2026-11-29)', () => {
  assert.equal(scb.isBlocked(1), false)
  for (const value of [2, 3, 0, 99, -1, null, undefined, '1', '', NaN]) assert.equal(scb.isBlocked(value), true, String(value))
})

test('spärrar vid sökning och kontaktuppslag: reklamkod 2 och okänd kod stänger allt, kanalspärrar per kanal, kodtabellfel öppnar inget', async () => {
  const base = falkopingRow(FALKOPING_NAMES[0])
  const rows = [
    { ...base, cfarNr: 1401, ben: 'Tar emot reklam' },
    { ...base, cfarNr: 1402, ben: 'Reklamspärr', reklamSparrTyp: 2 },
    { ...base, cfarNr: 1403, ben: 'Reklam saknas', reklamSparrTyp: null },
    { ...base, cfarNr: 1404, ben: 'Reklam okänd', reklamSparrTyp: 7 },
  ]
  const full = (cfarNr: number, codes: Record<string, unknown>) => jsonResponse({ ...base, cfarNr, aeStat: 1, anstKl: 3, naringsgrenar: [base.primarNaringsgren],
    tel: '0515-10 00 00', epost: 'info@exempel.example', ...codes })
  // Kodtabellerna svarar med fel: får inte öppna någon spärr
  override = path => {
    if (path.startsWith('/kodtabeller/') && path.includes('sparrtyp')) return jsonResponse({ title: 'Fel' }, 500)
    if (path.startsWith('/arbetsstallen/kommun/1499/count')) return jsonResponse({ count: rows.length })
    if (path.startsWith('/arbetsstallen/kommun/1499')) return jsonResponse({ pagination: { nextCursorId: null, limit: 5000, hasMore: false }, arbetsstallen: rows })
    const codes: Record<string, Record<string, unknown>> = {
      '1501': {}, '1502': { telefonSparrTyp: 2 }, '1503': { telefonSparrTyp: 3 }, '1504': { epostSparrTyp: 2 },
      '1505': { telefonSparrTyp: null, epostSparrTyp: undefined }, '1506': { reklamSparrTyp: 2 }, '1507': { reklamSparrTyp: null },
    }
    const m = path.match(/^\/arbetsstallen\/(15\d\d)\/full$/)
    return m ? full(Number(m[1]), codes[m[1]]) : undefined
  }
  const result = await scb.searchScbWorkplaces({ kod: '1499', namn: 'Falköping' }, [{ kod: '56110', namn: 'Restaurangverksamhet' }])
  assert.deepEqual(result.leads.map(l => l.name).filter(n => /reklam/i.test(n)), ['Tar emot reklam'])
  assert.equal(result.excluded.advertisingBlocked, 3, 'kod 2, null och okänd kod utesluts')

  const contact = (cfarNr: number) => scb.getWorkplaceContact(cfarNr)
  const open = await contact(1501)
  assert.equal(open?.phone.status, 'verified')
  assert.equal(open?.email.status, 'verified')
  assert.deepEqual((await contact(1502))?.phone, { value: null, status: 'blocked' }, 'telemarketingspärr')
  assert.deepEqual((await contact(1503))?.phone, { value: null, status: 'blocked' }, 'Nix-telefon')
  assert.equal((await contact(1503))?.email.status, 'verified', 'telefonspärren gäller bara telefon')
  assert.deepEqual((await contact(1504))?.email, { value: null, status: 'blocked' })
  assert.equal((await contact(1504))?.phone.status, 'verified', 'e-postspärren gäller bara e-post')
  const missing = await contact(1505)
  assert.deepEqual([missing?.phone, missing?.email], [{ value: null, status: 'blocked' }, { value: null, status: 'blocked' }], 'saknade koder spärrar')
  assert.equal(await contact(1506), null, 'reklamkod 2 stänger alla kanaler')
  assert.equal(await contact(1507), null, 'saknad reklamkod stänger alla kanaler')
})

// ─── Reklamspärrar för sparade SCB-leads (lib/leads/scbChecks.ts) ──────────

test('sparade SCB-leads: kontakter bara med verifierad, aktuell spärrstatus från SCB; fail closed i alla API-svar', async () => {
  const leadsRoute = load<typeof LeadsRoute>('@/app/api/leads/route')
  const itemRoute = load<typeof LeadItemRoute>('@/app/api/leads/[id]/route')
  const statusRoute = load<typeof import('@/app/api/leads/[id]/status/route')>('@/app/api/leads/[id]/status/route')
  const exportRoute = load<typeof ExportRoute>('@/app/api/account/export/route')
  const cookie = await createVerifiedUser(authRoute, 'scb-sparr@example.se')
  const PHONE = '031-200 20 01'
  const EMAIL = 'kontakt@sparr.example'
  const checks = () => db.query('SELECT count(*)::int AS n FROM scb_workplace_checks').then(r => Number(r.rows[0].n))
  await db.query('DELETE FROM scb_workplace_checks WHERE cfar_nr BETWEEN 2001 AND 2099')
  const before = await checks()

  // Klienten sparar kontaktuppgifter: ingen spärrstatus skapas av det
  const ids: Record<string, string> = {}
  for (const n of [2001, 2002, 2003, 2004, 2005, 2006, 2007]) {
    const res = await leadsRoute.POST(request('/api/leads', { body: { name: `Testbolag ${n}`, email: EMAIL, phone: PHONE, placeId: `scb:${n}`, source: 'scb' }, cookie }))
    assert.equal(res.status, 201)
    const { lead } = await res.json()
    assert.deepEqual([lead.email, lead.phone, lead.scb_check?.reason], ['', '', 'unverified'], 'POST-svaret döljer utan kontroll')
    ids[n] = lead.id
  }
  assert.equal(await checks(), before, 'klientdata skapar ingen spärrstatus')

  const set = (cfar: number, r: unknown, t: unknown, e: unknown, status = 'verified', age = '1 day') => db.query(
    `INSERT INTO scb_workplace_checks (cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at) VALUES ($1, $2, $3, $4, $5, now() - $6::interval)
     ON CONFLICT (cfar_nr) DO UPDATE SET reklam_code = $2, telefon_code = $3, epost_code = $4, status = $5, checked_at = now() - $6::interval`,
    [cfar, r, t, e, status, age])
  await set(2001, 1, 1, 1)                     // ospärrat
  await set(2002, 2, 1, 1)                     // reklamspärr: allt döljs
  await set(2003, 1, 3, 1)                     // Nix-telefon: bara telefon döljs
  await set(2004, 1, 1, null)                  // e-postkod saknas: e-post döljs
  await set(2005, 1, 1, 1, 'verified', '15 days') // för gammal
  await set(2006, null, null, null, 'not_found')
  // 2007: ingen rad

  const byName = (leads: { name: string; email: string; phone: string; scb_check?: { reason: string; hidden: string[] } }[]) =>
    Object.fromEntries(leads.filter(l => l.name.startsWith('Testbolag')).map(l => [l.name.slice(10), [l.email, l.phone, l.scb_check?.reason ?? null]]))
  const expected = {
    2001: [EMAIL, PHONE, null], 2002: ['', '', 'advertising'], 2003: [EMAIL, '', 'channel'], 2004: ['', PHONE, 'channel'],
    2005: ['', '', 'unverified'], 2006: ['', '', 'unverified'], 2007: ['', '', 'unverified'],
  }
  const list = async () => byName((await (await leadsRoute.GET(request('/api/leads', { cookie }))).json()).leads)
  assert.deepEqual(await list(), expected)
  // Detaljvy (PATCH-svaret), statusbyte och kontoexport följer samma regler
  const patched = (await (await itemRoute.PATCH(request(`/api/leads/${ids[2002]}`, { method: 'PATCH', body: { notes: 'x', nextFollowUp: null }, cookie }), params(ids[2002]))).json()).lead
  assert.deepEqual([patched.email, patched.phone], ['', ''])
  const statused = (await (await statusRoute.PUT(request(`/api/leads/${ids[2003]}/status`, { method: 'PUT', body: { status: 'kontaktad' }, cookie }), params(ids[2003]))).json()).lead
  assert.deepEqual([statused.email, statused.phone], [EMAIL, ''])
  // Maskningen gäller även när exporten av SCB-uppgifter är godkänd (standard är av, se testet om källans policy)
  sources.SOURCE_POLICIES.scb.export = true
  const exported = await (await exportRoute.POST(request('/api/account/export', { body: { password: 'säkert-lösenord-123' }, cookie }))).json()
  sources.SOURCE_POLICIES.scb.export = false
  assert.deepEqual(byName(exported.savedLeads), expected)

  // Ogiltigt cfarNr i ett SCB-lead: döljs
  await db.query(`UPDATE lead_contacts SET place_id = 'scb:abc' WHERE id = $1`, [ids[2001]])
  assert.deepEqual((await list())['2001'], ['', '', 'unverified'])
  await db.query(`UPDATE lead_contacts SET place_id = 'scb:2001' WHERE id = $1`, [ids[2001]])

  // Tabellen saknas (migrering inte körd): allt från SCB döljs, inget fel
  await db.query('ALTER TABLE scb_workplace_checks RENAME TO scb_workplace_checks_tmp')
  try {
    const res = await leadsRoute.GET(request('/api/leads', { cookie }))
    assert.equal(res.status, 200)
    assert.ok(Object.values(byName((await res.json()).leads)).every(([e, p, r]) => e === '' && p === '' && r === 'unverified'))
  } finally {
    await db.query('ALTER TABLE scb_workplace_checks_tmp RENAME TO scb_workplace_checks')
  }

  // GDPR-spärrlistan kan inte kontrolleras: allt döljs även med ospärrad SCB-status
  const key = process.env.ZOLTRA_SUPPRESSION_KEY
  delete process.env.ZOLTRA_SUPPRESSION_KEY
  try {
    const body = await (await leadsRoute.GET(request('/api/leads', { cookie }))).json()
    assert.equal(body.contactsHidden, true)
    assert.deepEqual(byName(body.leads)['2001'].slice(0, 2), ['', ''])
  } finally {
    process.env.ZOLTRA_SUPPRESSION_KEY = key
  }

  // Spärrstatus skapas bara av SCB:s eget svar i kontaktuppslaget
  await db.query('DELETE FROM scb_workplace_checks WHERE cfar_nr = 1001')
  await scb.getWorkplaceContact(1001)
  assert.deepEqual((await db.query('SELECT reklam_code, telefon_code, epost_code, status FROM scb_workplace_checks WHERE cfar_nr = 1001')).rows,
    [{ reklam_code: 1, telefon_code: 1, epost_code: 1, status: 'verified' }])
  await scb.getWorkplaceContact(1004)
  assert.equal((await db.query('SELECT reklam_code FROM scb_workplace_checks WHERE cfar_nr = 1004')).rows[0].reklam_code, 2, 'reklamspärr sparas')
})

test('sökhistorik från SCB: sparade kontakter döljs utan verifierad, aktuell spärrstatus', async () => {
  const history = load<typeof import('@/lib/leadSearches')>('@/lib/leadSearches')
  const uid = (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', ['scb-sparr@example.se'])).rows[0].id
  const result = (id: string) => ({ id, name: id, address: '', phone: '', email: null, website: '', rating: 0, reviewCount: 0, distanceKm: 0, sourceId: 'scb' })
  const saved = process.env.ZOLTRA_SEARCH_HISTORY_UNVERIFIED
  process.env.ZOLTRA_SEARCH_HISTORY_UNVERIFIED = '1'
  try {
  const searchId = await history.saveLeadSearch(uid, 'scb', { leadIndustry: 'kafé', searchCity: 'Göteborg', searchRadiusKm: 0, branches: [] } as never, '',
    [result('scb:2001'), result('scb:2007')] as never)
  assert.ok(searchId)
  const contact = { contactStatus: 'loaded', phone: { value: '031-1', status: 'verified', source: 'scb' }, email: { value: 'a@sparr.example', status: 'verified', source: 'scb' } }
  await history.saveSearchContact(uid, searchId, 'scb', 'scb:2001', contact)
  await history.saveSearchContact(uid, searchId, 'scb', 'scb:2007', contact)
  const loaded = await history.getLeadSearch(uid, searchId!)
  const c = loaded!.contacts as Record<string, { phone: { value: unknown; status: string }; email: { value: unknown; status: string } }>
  assert.deepEqual([c['scb:2001'].phone.value, c['scb:2001'].email.value], ['031-1', 'a@sparr.example'], 'ospärrat och aktuellt')
  assert.deepEqual([c['scb:2007'].phone, c['scb:2007'].email], [{ value: null, status: 'unverified' }, { value: null, status: 'unverified' }])
  sources.SOURCE_POLICIES.scb.export = true // maskningen gäller även med godkänd export (standard är av)
  const exported = (await history.exportLeadSearches(uid)).find(s => s.id === searchId)!
  sources.SOURCE_POLICIES.scb.export = false
  assert.equal((exported.contacts as typeof c)['scb:2007'].email.value, null, 'exporten maskas likadant')
  } finally {
    if (saved === undefined) delete process.env.ZOLTRA_SEARCH_HISTORY_UNVERIFIED; else process.env.ZOLTRA_SEARCH_HISTORY_UNVERIFIED = saved
  }
})

// ─── Omkontroll av spärrar (lib/leads/scbRecheck.ts, /api/cron/scb-recheck) ─

async function recheckSetup(saved: number[]) {
  await db.query(`DELETE FROM lead_contacts WHERE place_id LIKE 'scb:%'`)
  await db.query('DELETE FROM scb_workplace_checks')
  await db.query(`DELETE FROM api_rate_limits WHERE key IN ('lock:scb-recheck', 'scb:slot')`)
  const idOf = async (email: string) => (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0].id
  const uid = await idOf('scb-sparr@example.se')
  const other = await idOf('scb-anna@example.se')
  // Samma arbetsställe sparat av två användare ska bara kontrolleras en gång
  const seen = new Set<number>()
  for (const n of saved) {
    await db.query(`INSERT INTO lead_contacts (user_id, name, email, place_id, source) VALUES ($1, $2, '', $3, 'scb')`, [seen.has(n) ? other : uid, `Lead ${n}`, `scb:${n}`])
    seen.add(n)
  }
  await db.query(`INSERT INTO lead_contacts (user_id, name, email, place_id, source) VALUES ($1, 'Ogiltigt', '', 'scb:abc', 'scb')`, [uid])
}
const setCheck = (cfar: number, codes: [unknown, unknown, unknown], age: string, status = 'verified') => db.query(
  `INSERT INTO scb_workplace_checks (cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at) VALUES ($1, $2, $3, $4, $5, now() - $6::interval)`,
  [cfar, ...codes, status, age])
const checkRow = async (cfar: number) => (await db.query(
  `SELECT reklam_code, telefon_code, epost_code, status, round(extract(epoch FROM now() - checked_at) / 86400) AS days FROM scb_workplace_checks WHERE cfar_nr = $1`, [cfar])).rows[0]

test('omkontroll: cron-routen kräver CRON_SECRET och är spärrad i Production', async () => {
  const route = load<typeof import('@/app/api/cron/scb-recheck/route')>('@/app/api/cron/scb-recheck/route')
  const call = (auth?: string) => route.GET(new NextRequest(`${BASE}/api/cron/scb-recheck`, { headers: auth ? { authorization: auth } : {} }))
  await recheckSetup([])
  const saved = { CRON_SECRET: process.env.CRON_SECRET, VERCEL_ENV: process.env.VERCEL_ENV }
  try {
    delete process.env.CRON_SECRET
    assert.equal((await call('Bearer ')).status, 401, 'utan hemlighet nekas alla')
    assert.equal((await call()).status, 401)
    process.env.CRON_SECRET = 'test-cron-hemlighet'
    assert.equal((await call('Bearer fel')).status, 401)
    assert.equal((await call('test-cron-hemlighet')).status, 401)
    // Production: aktiverad (lib/launch-gate.json), men fortfarande bara med rätt hemlighet
    process.env.VERCEL_ENV = 'production'
    assert.equal((await call('Bearer fel')).status, 401)
    assert.equal((await call('Bearer test-cron-hemlighet')).status, 200, 'aktiverad i Production')
    process.env.VERCEL_ENV = 'preview'
    const ok = await call('Bearer test-cron-hemlighet')
    assert.equal(ok.status, 200)
    assert.deepEqual(await ok.json(), { checked: 0, failed: 0, staleOver10Days: 0, stoppedEarly: false })
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
})

test('omkontroll: unika sparade arbetsställen, saknad status först; koder utan /full; 404 ger not_found; aktuella hoppas över', async () => {
  const recheck = load<typeof import('@/lib/leads/scbRecheck')>('@/lib/leads/scbRecheck')
  await recheckSetup([1001, 1001, 1004, 9999, 1002, 1006, 1003])
  await setCheck(1002, [1, 1, 1], '2 days')  // aktuell: kontrolleras inte
  await setCheck(1006, [2, 2, 2], '8 days')  // äldre än 7 dagar: kontrolleras om
  const result = await recheck.recheckScbWorkplaces()
  assert.deepEqual(result, { checked: 5, failed: 0, staleOver10Days: 0, stoppedEarly: false })
  const lookups = fetchCalls.filter(u => u.includes('/arbetsstallen/') && !u.includes('/kommun/'))
  assert.deepEqual(lookups.map(u => u.slice(u.indexOf('/arbetsstallen/'))).sort(),
    ['/arbetsstallen/1001', '/arbetsstallen/1003', '/arbetsstallen/1004', '/arbetsstallen/1006', '/arbetsstallen/9999'], 'en gång per arbetsställe, aldrig /full')
  assert.deepEqual(await checkRow(1001), { reklam_code: 1, telefon_code: 1, epost_code: 1, status: 'verified', days: '0' })
  assert.equal((await checkRow(1004)).reklam_code, 2)
  assert.equal((await checkRow(1006)).reklam_code, 1, 'ny verifierad status ersätter den gamla')
  assert.equal((await checkRow(1003)).status, 'not_found', 'enskild näringsidkare: inga uppgifter')
  assert.equal((await checkRow(9999)).status, 'not_found')
  assert.equal((await checkRow(1002)).days, '2', 'aktuell kontroll lämnas orörd')
})

test('omkontroll: fel och 429 behåller tidigare status och tidpunkt; 429 avbryter; eftersläpning räknas', async () => {
  const recheck = load<typeof import('@/lib/leads/scbRecheck')>('@/lib/leads/scbRecheck')
  await recheckSetup([1001, 1002, 1005])
  await setCheck(1001, [1, 1, 1], '12 days')
  await setCheck(1005, [1, 1, 1], '9 days')
  // 1002 saknar status: kontrolleras först, och SCB svarar 500
  override = path => (path === '/arbetsstallen/1002' ? jsonResponse({ title: 'Fel' }, 500)
    : path === '/arbetsstallen/1001' ? new Response('{}', { status: 429, headers: { 'Retry-After': '1' } }) : undefined)
  const result = await recheck.recheckScbWorkplaces()
  assert.equal(result.failed, 2)
  assert.equal(result.checked, 0)
  assert.equal(result.stoppedEarly, true, '429 avbryter körningen')
  assert.equal(await checkRow(1002), undefined, 'inget sparat vid fel')
  assert.deepEqual(await checkRow(1001), { reklam_code: 1, telefon_code: 1, epost_code: 1, status: 'verified', days: '12' }, 'tidigare status och tidpunkt behålls')
  assert.equal((await checkRow(1005)).days, '9', 'inte kontrollerad efter 429')
  assert.equal(result.staleOver10Days, 2, '1002 (ingen status) och 1001 (12 dagar)')
  await db.query(`DELETE FROM api_rate_limits WHERE key = 'scb:slot'`)

  // Tidsgräns i uppslaget: räknas som fel, inget ändras
  override = path => (path.startsWith('/arbetsstallen/') ? Promise.reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })) : undefined)
  const timeout = await recheck.recheckScbWorkplaces()
  assert.equal(timeout.checked, 0)
  assert.equal((await checkRow(1001)).days, '12')
})

test('omkontroll: en körning i taget, tidsbudget och gemensam takt mot SCB', async () => {
  const recheck = load<typeof import('@/lib/leads/scbRecheck')>('@/lib/leads/scbRecheck')
  await recheckSetup([1001, 1002, 1003])
  // Pågående körning (färskt lås): ingen ny körning och inga SCB-anrop
  await db.query(`INSERT INTO api_rate_limits (key, window_start, count) VALUES ('lock:scb-recheck', now(), 1)`)
  resetFetchCalls()
  const busy = await recheck.recheckScbWorkplaces()
  assert.equal(busy.busy, true)
  assert.equal(fetchCalls.length, 0)
  // Ett utgånget lås (äldre än budgeten) tas över
  await db.query(`UPDATE api_rate_limits SET window_start = now() - interval '1 hour' WHERE key = 'lock:scb-recheck'`)
  // Ingen tid kvar i budgeten: inga uppslag startas
  const noTime = await recheck.recheckScbWorkplaces({ budgetMs: 0 })
  assert.deepEqual([noTime.checked, noTime.stoppedEarly, noTime.busy], [0, true, undefined])
  assert.equal((await db.query(`SELECT 1 FROM api_rate_limits WHERE key = 'lock:scb-recheck'`)).rows.length, 0, 'låset släpps')
  // Den gemensamma kön (ett anrop per intervall) gäller även omkontrollen
  const interval = process.env.ZOLTRA_SCB_MIN_INTERVAL_MS
  process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '150'
  scb.clearScbCache()
  try {
    const started = Date.now()
    const timed = await recheck.recheckScbWorkplaces()
    assert.equal(timed.checked, 3)
    assert.ok(Date.now() - started >= 280, 'minst två intervall mellan tre anrop')
  } finally {
    process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = interval
    scb.clearScbCache()
  }
})

test('Production: SCB är enda företagskälla – Google Places och okonfigurerad källa godtas inte', () => {
  const saved = { VERCEL_ENV: process.env.VERCEL_ENV, ZOLTRA_LEAD_SOURCE: process.env.ZOLTRA_LEAD_SOURCE }
  try {
    process.env.VERCEL_ENV = 'production'
    process.env.ZOLTRA_LEAD_SOURCE = 'google_places'
    assert.equal(sources.activeLeadSource(), null)
    process.env.ZOLTRA_LEAD_SOURCE = 'scb'
    assert.equal(sources.activeLeadSource(), 'scb')
    process.env.VERCEL_ENV = 'preview'
    process.env.ZOLTRA_LEAD_SOURCE = 'google_places'
    assert.equal(sources.activeLeadSource(), 'google_places', 'Preview och lokalt oförändrat')
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
})

test('enskilda näringsidkare känns igen på personnummerformat', () => {
  assert.equal(scb.isNaturalPerson('198001011234'), true)
  assert.equal(scb.isNaturalPerson('165560000001'), false)
  assert.equal(scb.isNaturalPerson('5560000001'), false)
  assert.equal(scb.isNaturalPerson(undefined), true)
})

test('lokalt mockläge använder testdata utan nätverksanrop', async () => {
  const saved = { NODE_ENV: process.env.NODE_ENV, ZOLTRA_MOCK_EXTERNAL: process.env.ZOLTRA_MOCK_EXTERNAL }
  Object.assign(process.env, { NODE_ENV: 'development', ZOLTRA_MOCK_EXTERNAL: '1' })
  delete process.env.SCB_API_KEY
  try {
    const kommun = await scb.findKommun('göteborgs kommun')
    assert.equal(kommun?.kod, undefined, 'genitiv-s matchas inte – kräver exakt kommunnamn')
    const result = await scb.searchScbWorkplaces({ kod: '1480', namn: 'Göteborg' }, [{ kod: '56110', namn: 'Restaurangverksamhet (testdata)' }])
    assert.ok(result.leads.length > 0)
    assert.equal(result.excluded.naturalPersons, 1)
    assert.equal(result.excluded.advertisingBlocked, 1)
    assert.equal(fetchCalls.length, 0)
  } finally {
    Object.assign(process.env, { NODE_ENV: saved.NODE_ENV })
    if (saved.ZOLTRA_MOCK_EXTERNAL === undefined) delete process.env.ZOLTRA_MOCK_EXTERNAL
  }
})

test('tidsgräns hos SCB: 503 med säker serverlogg, inga krediter dras', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-timeout@example.se')
  override = path => {
    if (!path.startsWith('/arbetsstallen/kommun/1480?')) return undefined
    throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })
  }
  const logged: unknown[][] = []
  const original = console.error
  console.error = (...args: unknown[]) => { logged.push(args) }
  try {
    const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
    assert.equal(res.status, 503)
    assert.match((await res.json()).error, /SCB:s företagsregister svarar inte just nu/)
  } finally {
    console.error = original
  }
  assert.equal(await creditsUsed('scb-timeout@example.se'), 0)
  const entry = logged.find(a => a[0] === '[zoltra] SCB-fel:')?.[1] as { status: number; message: string; path: string }
  assert.equal(entry.status, 0)
  assert.match(entry.message, /tidsgräns 45 s/)
  assert.match(entry.path, /^\/arbetsstallen\/kommun\/1480\?limit=5000/)
  assert.ok(!JSON.stringify(logged).includes('test-scb-nyckel'), 'nyckeln loggas aldrig')
})

test('SCB:s felbesked loggas utan nyckel och anropen hålls under 5 per sekund', async () => {
  override = path => (path.startsWith('/kodtabeller/kommunkoder') ? new Response(JSON.stringify({ title: 'Unauthorized', detail: 'Invalid or missing API key.' }), { status: 401 }) : undefined)
  await assert.rejects(scb.findKommun('Göteborg'), (err: InstanceType<typeof scb.ScbError>) =>
    err.status === 401 && err.detail === 'Unauthorized: Invalid or missing API key.' && !JSON.stringify(err).includes('test-scb-nyckel'))

  override = null
  scb.clearScbCache()
  process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '220'
  try {
    const started = Date.now()
    await Promise.all(Array.from({ length: 6 }, () => scb.scbGet('/arbetsstallen/kommun/1480/count')))
    // 6 anrop med minst 300 ms mellanrum i den gemensamma takten tar minst 5 × 300 ms
    assert.ok(Date.now() - started >= 5 * 300 - 20, `för snabbt: ${Date.now() - started} ms`)
    // Den gemensamma takten (alla serverinstanser) ligger i databasen
    const { rows } = await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM api_rate_limits WHERE key = 'scb:slot'`)
    assert.equal(rows[0].n, 1)
  } finally {
    process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '0'
  }
})

test('kontaktuppgifter per företag: verifierade, saknade, spärrade och ej tillgängliga – kräver inloggning', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-kontakt@example.se')
  const grant = await grantFor('scb-kontakt@example.se')
  const contact = load<typeof ContactRoute>('@/app/api/find-leads/contact/route').POST
  const get = async (id: unknown, c: string | null = cookie) => {
    const res = await contact(request('/api/find-leads/contact', { body: { id, grant }, cookie: c ?? undefined }))
    return { status: res.status, body: await res.json() }
  }
  assert.equal((await get('scb:1001', null)).status, 401)
  assert.equal((await get('1001')).status, 400)
  assert.equal((await get('scb:abc')).status, 400)

  // SCB-uppgifter behålls; webbplatsen bekräftas via organisationsnummer på sidan
  assert.deepEqual((await get('scb:1001')).body, { contactStatus: 'loaded',
    phone: { value: '031-100 10 01', status: 'verified', source: 'scb', scope: 'workplace' }, email: { value: 'info@hamnen.example', status: 'verified', source: 'scb', scope: 'workplace' },
    website: { value: 'https://hamnen.example/', status: 'verified', source: 'website' } })
  // Saknad telefon kompletteras från den bekräftade webbplatsens tel:-länk (källa: webbplats)
  assert.deepEqual((await get('scb:1002')).body, { contactStatus: 'loaded',
    phone: { value: '+46 31 123 45 67', status: 'verified', source: 'website', scope: 'company' }, email: { value: 'kontakt@kvarnen.example', status: 'verified', source: 'scb', scope: 'workplace' },
    website: { value: 'https://kvarnen.example/', status: 'verified', source: 'website' } })
  // Spärrad telefon fylls aldrig i från webbplatsen
  const bistro = (await get('scb:1005')).body
  assert.deepEqual(bistro.phone, { value: null, status: 'blocked' })
  assert.equal(bistro.website.value, 'https://telefonsparr.example/')
  // Ingen e-post hos SCB: ingen webbplats och inget gissat
  // Ingen e-post hos SCB: det juridiska namnet (Namnlösa Restaurangen AB) prövas, men webbplatsen finns inte – inget gissas
  assert.deepEqual((await get('scb:1007')).body, { contactStatus: 'loaded',
    phone: { value: null, status: 'missing' }, email: { value: null, status: 'missing' }, website: { value: null, status: 'missing', reason: 'not_reachable' } })
  assert.ok(fetchCalls.some(u => u.endsWith('/juridiskaenheter/165560000007')), 'juridiskt namn som reserv')
  assert.ok(fetchCalls.includes('https://namnlosarestaurangen.se/'))
  // Enskild firma och reklamspärrat arbetsställe lämnas aldrig ut
  assert.deepEqual((await get('scb:1003')).body, { contactStatus: 'unavailable' })
  assert.deepEqual((await get('scb:1004')).body, { contactStatus: 'unavailable' })
  assert.deepEqual((await get('scb:9999')).body, { contactStatus: 'unavailable' })
  assert.equal(await creditsUsed('scb-kontakt@example.se'), 0, 'kostar inga krediter')
})

test('branscher före sökningen: förhandsvisning, användarens val styr sökningen, okända koder ignoreras', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-bransch@example.se')
  const branches = load<typeof BranchesRoute>('@/app/api/find-leads/branches/route').GET
  const preview = async (q: string) => (await (await branches(request(`/api/find-leads/branches?q=${encodeURIComponent(q)}`, { cookie }))).json())
  assert.equal((await branches(request('/api/find-leads/branches?q=bageri'))).status, 401)

  const p = await preview('restaurang, caféverksamhet')
  assert.equal(p.source, 'scb')
  // Kända sökord ger bara sina kontrollerade koder: inte hotell med restaurangrörelse
  assert.ok(p.branches.some((b: { kod: string }) => b.kod === '56110'))
  assert.ok(!p.branches.some((b: { kod: string }) => b.kod === '55101'), 'hotell följer inte med "restaurang"')
  assert.ok(p.branches.some((b: { kod: string }) => b.kod === '56301'), 'fritextmatchning för ord utan synonymlista')

  // Användaren har valt bort restaurang: bara kaféer
  const res = await findLeads(request('/api/find-leads', { body: { ...SEARCH, sniCodes: ['56301'] }, cookie }))
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.deepEqual(data.leads.map((l: { id: string }) => l.id), ['scb:1002'])
  assert.deepEqual(data.branches, [{ kod: '56301', namn: 'Caféverksamhet (testdata)' }])

  // Bara okända eller ogiltiga koder: ingen sökning och inga krediter
  const bad = await findLeads(request('/api/find-leads', { body: { ...SEARCH, sniCodes: ['99999', 'x'] }, cookie }))
  assert.equal(bad.status, 400)
  assert.equal(await creditsUsed('scb-bransch@example.se'), 10)
})

// Verkliga klartexter ur SCB:s kodtabell (hämtad 4 november 2026), bland dem vårdkoder som tidigare matchades fel
const REAL_SNI = [
  { kod: '10710', klartext: 'Tillverkning av mjukt matbröd och färska bakverk' },
  { kod: '10721', klartext: 'Knäckebrödstillverkning' },
  { kod: '10830', klartext: 'Framställning av te och kaffe' },
  { kod: '46370', klartext: 'Partihandel med kaffe, te, kakao och kryddor' },
  { kod: '47241', klartext: 'Detaljhandel med bröd och konditorivaror' },
  { kod: '49110', klartext: 'Tung järnvägstransport, passagerartrafik' },
  { kod: '55101', klartext: 'Hotellverksamhet med restaurangrörelse' },
  { kod: '56110', klartext: 'Restaurangverksamhet' },
  { kod: '56120', klartext: 'Mobil restaurangverksamhet' },
  { kod: '87201', klartext: 'Boende med särskild service för personer med psykisk funktionsnedsättning' },
  { kod: '87202', klartext: 'Boende med särskild service för barn och ungdomar med missbruksproblem' },
  { kod: '87203', klartext: 'Boende med särskild service för vuxna med missbruksproblem' },
  { kod: '95311', klartext: 'Allmän service och reparation av motorfordon utom motorcyklar' },
]

test('SNI-matchning: kontrollerade synonymer först, inga vårdkoder för bagerier och kaféer, inga delordsträffar', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(REAL_SNI)) : undefined)
  const codes = async (terms: string[]) => (await scb.findNaringsgrenar(terms)).map(b => b.kod + (b.optional ? '?' : ''))

  assert.deepEqual(await codes(['Bagerier', 'konditorier', 'kaféer']), ['10710', '47241', '56110'])
  // Ett allmänt ord före kaféerna tränger inte undan dem och ger inga boenden med "särskild service"
  assert.deepEqual(await codes(['bagerier', 'service', 'kaféer']), ['10710', '47241', '56110'])
  for (const generic of ['service', 'företag', 'handel', 'personal', 'mat', 'kök', 'butiker']) {
    assert.deepEqual(await codes([generic]), [], generic)
  }
  // Fritextträffar bredvid kontrollerade koder är bara förslag (inte förvalda)
  assert.deepEqual(await codes(['bagerier', 'kaféer', 'boende']), ['10710', '47241', '56110', '87201?', '87202?'])
  // Kaféord
  for (const cafe of ['fika', 'fik', 'fikor', 'kafeteria', 'kafeterior', 'cafés', 'Café', 'kaffebar', 'kaffebarer']) {
    assert.deepEqual(await codes([cafe]), ['56110'], cafe)
  }
  // Fritext bara som hela ord eller ordbörjan, minst 4 tecken: "rafik" ger inte passagerartrafik, "bak" ger inget
  assert.deepEqual(await codes(['rafik']), [])
  assert.deepEqual(await codes(['ervice']), [])
  assert.deepEqual(await codes(['bak']), [])
  // Utan kontrollerade synonymer är fritextträffarna förvalda som tidigare
  assert.deepEqual(await codes(['kaffe']), ['10830', '46370'])
  assert.deepEqual(await codes(['knäckebröd']), ['10721'])
  assert.equal(fetchCalls.filter(u => u.endsWith('/kodtabeller/naringsgrenkoder')).length, 1, 'kodtabellen hämtas en gång (cachas)')
})

// Klartexter ur SCB:s SNI 2025-struktur (scb.se/sni2025, hämtad 9 november 2026) för de nya synonymerna och för
// "kontor"-koder som aldrig får föreslås bara utifrån ordet kontor
const SNI_2025 = [
  ...REAL_SNI,
  { kod: '25530', klartext: 'Metallegoarbeten' },
  { kod: '28230', klartext: 'Tillverkning av kontorsmaskiner och kontorsutrustning, utom datorer och kringutrustning' },
  { kod: '31001', klartext: 'Tillverkning av kontors- och butiksmöbler' },
  { kod: '41000', klartext: 'Byggande av bostadshus och andra byggnader' },
  { kod: '43320', klartext: 'Byggnadssnickeriarbeten' },
  { kod: '43999', klartext: 'Annan övrig specialiserad bygg- och anläggningsverksamhet' },
  { kod: '46472', klartext: 'Partihandel med kontorsmöbler' },
  { kod: '56300', klartext: 'Barverksamhet' },
  { kod: '68201', klartext: 'Uthyrning och förvaltning av egna eller arrenderade bostäder' },
  { kod: '68202', klartext: 'Uthyrning och förvaltning av egna eller arrenderade industrilokaler' },
  { kod: '68203', klartext: 'Uthyrning och förvaltning av egna eller arrenderade, andra lokaler' },
  { kod: '68204', klartext: 'Förvaltning i bostadsrättsföreningar' },
  { kod: '68209', klartext: 'Övrig förvaltning av egna eller arrenderade fastigheter' },
  { kod: '68320', klartext: 'Fastighetsförvaltning på uppdrag' },
  { kod: '69101', klartext: 'Advokatbyråverksamhet' },
  { kod: '69102', klartext: 'Juridiska byråers verksamhet m.m.' },
  { kod: '70100', klartext: 'Verksamheter som utövas av huvudkontor' },
  { kod: '77330', klartext: 'Uthyrning och leasing av kontorsmaskiner, kontorsutrustning och datorer' },
  { kod: '81210', klartext: 'Lokalvård' },
  { kod: '81221', klartext: 'Rengöring av byggnader' },
  { kod: '82100', klartext: 'Kontorstjänster' },
  { kod: '95312', klartext: 'Plåt-, lack- och glasreparationer på motorfordon utom motorcyklar' },
  { kod: '96210', klartext: 'Frisörer och barberare' },
]

test('SNI-matchning: synonymer i längre beskrivningar, pluralformer och nya verifierade branscher', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_2025)) : undefined)
  const codes = async (terms: string[]) => (await scb.findNaringsgrenar(terms)).map(b => b.kod + (b.optional ? '?' : ''))
  const cases: [string, string[]][] = [
    ['små byggföretag', ['41000', '43320', '43999']],
    ['lokala restauranger', ['56110', '56120']],
    ['Restauranger i centrum', ['56110', '56120']],
    ['pizzeria', ['56110']],
    ['pizzerior', ['56110']],
    ['frisörsalonger', ['96210']],
    ['bilverkstäder', ['95311', '95312']],
    ['bilverkstad', ['95311', '95312']],
    ['mekanisk verkstad', ['25530']],
    ['mekaniska verkstäder', ['25530']],
    ['fastighetsbolag', ['68201', '68202', '68203']],
    ['bostadsrättsföreningar', ['68204']],
    ['advokatbyråer', ['69101', '69102']],
    ['IT-konsulter', []], // 62100/62201 finns inte i testtabellen: bara koder som finns i SCB:s tabell används
    // Synonymer och böjningsformer från testpersonens feedback
    ['restaurang', ['56110', '56120']],
    ['restaurangerna', ['56110', '56120']],
    ['restaurang-', ['56110', '56120']], // "restaurang- och caféföretag" delas till "restaurang-"
    ['restaurant', ['56110', '56120']],
    ['restauranter', ['56110', '56120']],
    ['krog', ['56110', '56120']],
    ['krogar', ['56110', '56120']],
    ['pizzerian', ['56110']],
    ['pizzeriorna', ['56110']],
    ['café', ['56110']],
    ['kafé', ['56110']],
    ['kaféet', ['56110']],
    ['Caféet', ['56110']],
    ['kaféerna', ['56110']],
    ['bar', ['56300']],
    ['bygg-', ['41000', '43320', '43999']],
    // Inga nya delordsträffar eller fritextträffar
    ['restaurangkedja', []],
    ['krogshow', []],
    ['pizza', []],
    ['catering', []], // väntar på verifierade koder
  ]
  for (const [term, expected] of cases) assert.deepEqual(await codes([term]), expected, term)
  // Fritext som tidigare: fastighetsförvaltning hittas i klartexten (förvald, inga synonymer i sökningen)
  assert.deepEqual(await codes(['fastighetsförvaltning']), ['68320'])
})

// Alla koder i synonymlistan (övriga med neutral klartext), så att stavningsförslagen prövas mot alla synonymer
const ALL_SYNONYM_CODES = ['10710', '47241', '96210', '96220', '95311', '95312', '25530', '86230', '81210', '81221', '81230',
  '41000', '43320', '43999', '69201', '68310', '68201', '68202', '68203', '68204', '69101', '69102', '55101', '55103', '93130',
  '43210', '43229', '43341', '47111', '47112', '47761', '62100', '62201', '73111', '49410', '56110', '56120', '56300']
const SNI_ALL = [...SNI_2025, ...ALL_SYNONYM_CODES.filter(kod => !SNI_2025.some(r => r.kod === kod)).map(kod => ({ kod, klartext: `Testbransch ${kod}` }))]

test('SNI-matchning: stavfel ger "Menade du" men aldrig en bransch utan bekräftelse', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_ALL)) : undefined)
  const interpret = (terms: string[]) => scb.interpretNaringsgrenar(terms)

  // Troliga stavfel: ett förslag, inga branscher och ingen automatisk korrigering
  for (const [term, suggestion] of [['resturang', 'restaurang'], ['restarang', 'restaurang'], ['Resturanger', 'restaurang'],
    ['restuarang', 'restaurang'], ['lokala resturanger', 'restaurang'], ['pizzzeria', 'pizzeria'], ['frisörsallong', 'frisörsalong'],
    ['elektiker', 'elektriker'], ['redovisningsbyra', 'redovisningsbyrå'], ['rörmockare', 'rörmokare'], ['tandläkre', 'tandläkare']]) {
    const r = await interpret([term])
    assert.deepEqual(r.branches, [], term)
    assert.deepEqual([r.terms[0].status, r.terms[0].suggestions, r.terms[0].note], ['typo', [suggestion], `Menade du: ${suggestion}?`], term)
  }
  // Korrekta ord fungerar som tidigare, utan förslag
  for (const term of ['restaurang', 'restauranger', 'pizzeria', 'kafé', 'bageri', 'frisör', 'elektriker']) {
    const r = await interpret([term])
    assert.equal(r.terms[0].status, 'matched', term)
    assert.equal(r.terms[0].suggestions, undefined, term)
  }
  // Flera branscher: de korrekta används, stavfelet föreslås men används inte
  const multi = await interpret(['bageri', 'resturang', 'frisör'])
  assert.deepEqual(multi.branches.map(b => b.kod), ['10710', '47241', '96210'])
  assert.deepEqual(multi.terms.map(t => [t.status, t.suggestions]), [['matched', undefined], ['typo', ['restaurang']], ['matched', undefined]])

  // Lika nära två olika branscher: båda visas som alternativ, ingen väljs
  const two = await interpret(['mälare'])
  assert.deepEqual([two.branches, two.terms[0].suggestions, two.terms[0].note], [[], ['mäklare', 'målare'], 'Menade du: mäklare eller målare?'])

  // Osäkra ord, korta ord och ord som ligger nära en annan bransch ger inget förslag (ingen gissning)
  for (const term of ['rest', 'resto', 'restaurangkedja', 'fiska', 'hotel', 'bagare', 'målning', 'mäklarfirma', 'städning',
    'bilar', 'kafferosteri', 'xyzabc', 'gymnasium', 'florister', 'byggare', 'redovisare', 'konsult', 'ekonomi', 'it-support']) {
    const r = await interpret([term])
    assert.ok(!r.terms[0].suggestions, `${term}: ${r.terms[0].suggestions}`)
    assert.ok(!r.branches.some(b => !b.optional && r.terms[0].status === 'typo'), term)
  }
  // Förslaget bekräftas genom att sökordet byts ut och tolkas på nytt som ett vanligt sökord
  const fixed = replaceTerm(multi.terms, 'resturang', 'restaurang')
  assert.equal(fixed, 'bageri, restaurang, frisör')
  assert.deepEqual((await interpret(fixed.split(', '))).branches.map(b => b.kod), ['10710', '47241', '56110', '56120', '96210'])
})

test('SCB-sökning: ett stavfel ger "Menade du" och kostar inget', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_ALL)) : undefined)
  scb.clearScbCache()
  const cookie = await createVerifiedUser(authRoute, 'scb-stavfel@example.se')
  const branches = load<typeof BranchesRoute>('@/app/api/find-leads/branches/route').GET
  const res = await findLeads(request('/api/find-leads', { body: { ...SEARCH, leadIndustry: 'resturang' }, cookie }))
  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /Menade du "restaurang"\? Ändra sökordet/)
  assert.equal(await creditsUsed('scb-stavfel@example.se'), 0)
  const preview = await (await branches(request('/api/find-leads/branches?q=resturang', { cookie }))).json()
  assert.deepEqual([preview.branches, preview.terms[0].status, preview.terms[0].suggestions], [[], 'typo', ['restaurang']])
  scb.clearScbCache()
})

test('SNI-matchning: kontor, tvetydiga och breda ord blir ingen förvald bransch och förklaras', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_2025)) : undefined)
  const interpret = (terms: string[]) => scb.interpretNaringsgrenar(terms)
  const codes = async (terms: string[]) => (await interpret(terms)).branches.map(b => b.kod + (b.optional ? '?' : ''))

  // "kontor" är en arbetsplatstyp: inga kontorsmaskiner, kontorsmöbler, kontorstjänster eller fastighetskoder
  for (const term of ['kontor', 'kontoren', 'Kontor']) {
    const r = await interpret([term])
    assert.deepEqual(r.branches, [], term)
    assert.equal(r.terms[0].status, 'workplace')
    assert.match(r.terms[0].note ?? '', /typ av arbetsplats/)
  }
  const mixed = await interpret(['restauranger', 'kaféer', 'kontor'])
  assert.deepEqual(mixed.branches.map(b => b.kod), ['56110', '56120'])
  assert.deepEqual(mixed.terms.map(t => [t.term, t.status]), [['restauranger', 'matched'], ['kaféer', 'matched'], ['kontor', 'workplace']])

  // "verkstad" är tvetydigt: både bilverkstad och mekanisk verkstad föreslås, ingen är förvald
  for (const term of ['verkstad', 'verkstäder']) {
    assert.deepEqual(await codes([term]), ['95311?', '95312?', '25530?'], term)
    assert.equal((await interpret([term])).terms[0].status, 'ambiguous')
  }
  // Breda ord och allmänna ord (tillverkningsindustri ger bara valbara exempel, inga förvalda koder)
  for (const term of ['tillverkningsindustri', 'hantverkare i regionen', 'service']) {
    const r = await interpret([term])
    assert.ok(r.branches.every(b => b.optional), term)
    assert.equal(r.terms[0].status, 'broad', term)
  }
  // Okänt ord och ord som inte fick plats bland högst 5 branscher
  assert.equal((await interpret(['zzzbransch'])).terms[0].status, 'unmatched')
  const full = await interpret(['byggföretag', 'bageri', 'frisör'])
  assert.deepEqual(full.branches.map(b => b.kod), ['41000', '43320', '43999', '10710', '47241'])
  assert.deepEqual(full.terms[2], { term: 'frisör', status: 'unmatched', codes: [], note: 'Högst 5 branscher per sökning – ta bort ett annat sökord för att få med detta.' })
})

// Metallkoder ur SCB:s SNI 2025-register, för breda tillverkningsord och metallbearbetning
const SNI_METAL = [
  ...SNI_ALL,
  { kod: '25400', klartext: 'Smidning och formning av metall och pulvermetallurgi' },
  { kod: '25510', klartext: 'Beläggning och överdragning av metall' },
]

test('SNI-matchning: breda tillverkningsord förklaras och ger bara valbara exempel', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_METAL)) : undefined)
  const interpret = (terms: string[]) => scb.interpretNaringsgrenar(terms)
  for (const term of ['tillverkningsföretag', 'tillverkningsföretagen', 'tillverkningsindustri', 'tillverkning', 'tillverkare',
    'industriföretag', 'industri', 'industrier']) {
    const r = await interpret([term])
    assert.equal(r.terms[0].status, 'broad', term)
    assert.match(r.terms[0].note ?? '', /Vilken typ av tillverkning söker du\?/, term)
    // Aldrig de första "Tillverkning av …"-koderna ur registret, bara verifierade exempel som inte är förvalda
    assert.deepEqual(r.branches.map(b => b.kod + (b.optional ? '?' : '')), ['25400?', '25510?', '25530?', '10710?'], term)
  }
  // "tillverkning av …" söks som tidigare mot klartexten
  assert.deepEqual((await interpret(['tillverkning av kontorsmaskiner'])).branches.map(b => b.kod), ['28230'])
})

test('SNI-matchning: metallbearbetning visar relevanta metallbranscher som alternativ', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_METAL)) : undefined)
  const interpret = (terms: string[]) => scb.interpretNaringsgrenar(terms)
  const codes = async (terms: string[]) => (await interpret(terms)).branches.map(b => b.kod + (b.optional ? '?' : ''))
  for (const term of ['metallbearbetning', 'Metallbearbetning']) {
    const r = await interpret([term])
    assert.equal(r.terms[0].status, 'ambiguous', term)
    assert.deepEqual(r.branches.map(b => b.kod + (b.optional ? '?' : '')), ['25400?', '25510?', '25530?'], term)
  }
  // Mekanisk verkstad är oförändrat förvald
  assert.deepEqual(await codes(['mekanisk verkstad']), ['25530'])
  // Flera branscher: restaurangkoderna förvalda, metallbranscherna valbara
  assert.deepEqual(await codes(['restaurang', 'metallbearbetning']), ['56110', '56120', '25400?', '25510?', '25530?'])
  // Bara koder som finns i appens kodtabell visas
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_ALL)) : undefined)
  scb.clearScbCache()
  assert.deepEqual(await codes(['metallbearbetning']), ['25530?'])
  scb.clearScbCache()
})

test('SNI-matchning: upp till tre stavfel i långa ord, restriktivt för korta ord', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_METAL)) : undefined)
  scb.clearScbCache()
  const interpret = (terms: string[]) => scb.interpretNaringsgrenar(terms)
  for (const [term, suggestion] of [
    ['metallbearbeting', 'metallbearbetning'], // ett fel
    ['metalbearbeting', 'metallbearbetning'], // två fel
    ['metalbaerbeting', 'metallbearbetning'], // tre fel (borttagning, omkastning, borttagning)
    ['tillverkningsföretg', 'tillverkningsföretag'],
    ['tilverkningsföretg', 'tillverkningsföretag'],
    ['tilverknigsföretg', 'tillverkningsföretag'],
    ['redovisnigsbyra', 'redovisningsbyrå'],
    ['redvisnigsbyra', 'redovisningsbyrå'],
    ['metallegoarbten', 'metallegoarbeten'], // ord ur SCB:s klartext
  ]) {
    const r = await interpret([term])
    assert.deepEqual(r.branches, [], term)
    assert.deepEqual([r.terms[0].status, r.terms[0].suggestions], ['typo', [suggestion]], term)
  }
  // Korta ord: högst ett fel, och ord under fem tecken får inga förslag
  for (const term of ['brgri', 'restrng', 'bgri', 'krpg', 'tillverkxyzabcq', 'metallxyzbearb']) {
    assert.ok(!(await interpret([term])).terms[0].suggestions, term)
  }
  // Efter bekräftelsen tolkas förslaget som ett vanligt sökord: metallbranscherna visas som val
  const typo = await interpret(['metallbearbeting', 'byggföretag'])
  assert.deepEqual(typo.branches.map(b => b.kod), ['41000', '43320', '43999'])
  const fixed = replaceTerm(typo.terms, 'metallbearbeting', 'metallbearbetning')
  assert.equal(fixed, 'metallbearbetning, byggföretag')
  const after = await interpret(fixed.split(', '))
  assert.deepEqual(after.branches.map(b => b.kod + (b.optional ? '?' : '')), ['41000', '43320', '43999', '25400?', '25510?'])
  // Ord ur klartexten söks som fritext efter bekräftelsen
  assert.deepEqual((await interpret(['metallegoarbeten'])).branches.map(b => b.kod), ['25530'])
  // Befintliga branscher oförändrade
  for (const [term, expected] of [['restaurang', ['56110', '56120']], ['byggföretag', ['41000', '43320', '43999']], ['redovisningsbyrå', ['69201']]] as const) {
    assert.deepEqual((await interpret([term])).branches.map(b => b.kod), expected, term)
  }
  scb.clearScbCache()
})

test('SCB-sökning: breda ord, metallbearbetning och stavfel kostar inga krediter', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_METAL)) : undefined)
  scb.clearScbCache()
  const cookie = await createVerifiedUser(authRoute, 'scb-tillverkning@example.se')
  for (const [term, error] of [['tillverkningsföretag', /Prova ett annat ord/], ['metallbearbetning', /Prova ett annat ord/],
    ['metallbearbeting', /Menade du "metallbearbetning"\?/]] as const) {
    const res = await findLeads(request('/api/find-leads', { body: { ...SEARCH, leadIndustry: term }, cookie }))
    assert.equal(res.status, 400, term)
    assert.match((await res.json()).error, error, term)
  }
  assert.equal(await creditsUsed('scb-tillverkning@example.se'), 0)
  scb.clearScbCache()
})

// Målgruppsbeskrivningen ("Vilka kunder vill du nå?") ger bara kontrollerade branschord som valbara förslag
const LONG_IT_AUDIENCE = 'IT-konsultföretag, mjukvaruföretag och IT-tjänsteleverantörer som vill öka sin försäljning, hitta nya kunder och utveckla sin marknadsföring.'
const SNI_ENERGY = [...SNI_ALL, { kod: '35300', klartext: 'Försörjning av värme och kyla' }]

test('målgrupp → branschförslag: bara kontrollerade branschord, aldrig lösryckta ord eller orelaterade koder', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_ENERGY)) : undefined)
  scb.clearScbCache()
  const cases: [string, string[]][] = [
    [LONG_IT_AUDIENCE, ['it-konsult']],
    ['IT-konsultföretag och mjukvaruföretag', ['it-konsult']],
    ['Redovisningsbyråer och ekonomikonsulter', ['redovisningsbyrå']],
    ['Restauranger och kaféer', ['restaurang', 'kafé']],
    ['Byggföretag och elektriker', ['byggföretag', 'elektriker']],
    ['Mekaniska verkstäder i regionen', ['mekanisk verkstad']],
    ['Små och medelstora företag som vill öka sin försäljning, försörjning och marknadsföring', []],
    ['', []],
  ]
  for (const [audience, expected] of cases) assert.deepEqual(await scb.audienceIndustries(audience), expected, audience)
  // Varje förslag tolkas som en vanlig bransch när användaren väljer det
  const picked = await scb.interpretNaringsgrenar(['it-konsult', 'redovisningsbyrå', 'kafé'])
  assert.deepEqual(picked.terms.map(t => t.status), ['matched', 'matched', 'matched'])
  assert.deepEqual(picked.branches.map(b => b.kod), ['62100', '62201', '69201', '56110'])

  // Vanliga ord i branschfältet ger ingen energiförsörjning: inget stavningsförslag och ingen kod
  for (const term of ['försäljning', 'marknadsföring', 'hitta nya kunder', 'utveckla sin marknadsföring']) {
    const r = await scb.interpretNaringsgrenar([term])
    assert.ok(!r.branches.some(b => b.kod === '35300'), term)
    assert.ok(!(r.terms[0].suggestions ?? []).includes('försörjning'), term)
  }
  // Stavfel i kontrollerade branschord fungerar som tidigare
  assert.deepEqual((await scb.interpretNaringsgrenar(['metallbearbeting'])).terms[0].suggestions, ['metallbearbetning'])
  assert.deepEqual((await scb.interpretNaringsgrenar(['resturang'])).terms[0].suggestions, ['restaurang'])
  scb.clearScbCache()
})

test('målgrupp i förhandsvisning och sökning: bara förslag, ingen tolkning eller sökning av beskrivningen', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_ENERGY)) : undefined)
  scb.clearScbCache()
  const email = 'scb-malgrupp@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const branches = load<typeof BranchesRoute>('@/app/api/find-leads/branches/route').GET
  const audience = encodeURIComponent(LONG_IT_AUDIENCE)
  // Tomt branschfält: inga branscher och inga tolkade ord, bara förslagen
  const empty = await (await branches(request(`/api/find-leads/branches?q=&audience=${audience}`, { cookie }))).json()
  assert.deepEqual([empty.branches, empty.terms, empty.suggestions], [[], [], ['it-konsult']])
  // Egna branschord tolkas som tidigare; målgruppen påverkar inte tolkningen
  const own = await (await branches(request(`/api/find-leads/branches?q=restaurang&audience=${audience}`, { cookie }))).json()
  assert.deepEqual(own.branches.map((b: { kod: string }) => b.kod), ['56110', '56120'])
  assert.deepEqual(own.terms.map((t: { term: string }) => t.term), ['restaurang'])
  assert.deepEqual(own.suggestions, ['it-konsult'])
  // Sökning utan egna branscher: målgruppen används inte som sökord, inget dras
  const res = await findLeads(request('/api/find-leads', { body: { ...SEARCH, leadIndustry: '', targetAudience: LONG_IT_AUDIENCE }, cookie }))
  assert.equal(res.status, 400)
  assert.equal((await res.json()).error, 'Ange vilka branscher du vill söka efter.')
  assert.deepEqual(await usageOf(email), { credits: 0, searches: 0 })
  scb.clearScbCache()
})

test('steg 2 i sidan: branschfältet fylls aldrig från målgruppen, förslagen läggs till utan att skriva över', () => {
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  assert.doesNotMatch(page, /suggestIndustries/)
  const toLeads = page.slice(page.indexOf('const goToLeads'), page.indexOf("setActiveTab('leads')", page.indexOf('const goToLeads')))
  assert.doesNotMatch(toLeads, /leadIndustry/, 'branschfältet rörs inte vid steg 2')
  // Ett förslag läggs till efter användarens egna ord
  assert.match(page, /leadIndustry: prev\.leadIndustry\.trim\(\) \? `\$\{prev\.leadIndustry\.trim\(\)\.replace\(\/,\$\/, ''\)\}, \$\{s\}` : s/)
  assert.match(page, /Förslag utifrån din målgrupp/)
})

test('SNI-matchning: inga lösa delord och inga vårdkoder i längre beskrivningar', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_2025)) : undefined)
  const codes = async (terms: string[]) => (await scb.findNaringsgrenar(terms)).map(b => b.kod)
  // Synonymer bara som hela ord: "bar" i barnfamiljer, "bygg" i bygghandel, "it" i "kvalitet", "fik" i "trafik"
  assert.deepEqual(await codes(['barnfamiljer']), [])
  assert.ok(!(await codes(['bygghandel'])).includes('41000'))
  assert.deepEqual(await codes(['kvalitetsföretag']), [])
  assert.deepEqual(await codes(['trafikskolor']), [])
  // Bagerier och kaféer i längre beskrivningar ger inga boenden med särskild service
  for (const term of ['små bagerier med service', 'kaféer och service', 'lokala bagerier']) {
    const result = await codes([term])
    assert.ok(result.length > 0 && result.every(k => !k.startsWith('87')), `${term}: ${result.join(',')}`)
  }
  // Ett tvetydigt ord får inte ge bilverkstäder som förvalda koder i sökningen
  const cookie = await createVerifiedUser(authRoute, 'scb-sni-verkstad@example.se')
  const res = await findLeads(request('/api/find-leads', { body: { ...SEARCH, leadIndustry: 'verkstäder' }, cookie }))
  assert.equal(res.status, 400)
  assert.equal(await creditsUsed('scb-sni-verkstad@example.se'), 0)
})

test('SNI-förhandsvisning: visar ord som inte blev en bransch och kräver godkännande för en delvis tolkad sökning', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-sni-terms@example.se')
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_2025)) : undefined)
  const branches = load<typeof BranchesRoute>('@/app/api/find-leads/branches/route').GET
  const p = await (await branches(request(`/api/find-leads/branches?q=${encodeURIComponent('restauranger, kontor och verkstäder')}`, { cookie }))).json()
  assert.deepEqual(p.branches.map((b: { kod: string; optional?: boolean }) => [b.kod, b.optional ?? false]),
    [['56110', false], ['56120', false], ['95311', true], ['95312', true], ['25530', true]])
  assert.deepEqual(p.terms.map((t: { term: string; status: string }) => [t.term, t.status]), [['restauranger', 'matched'], ['kontor', 'workplace'], ['verkstäder', 'ambiguous']])

  // Förvalt: bara restaurangkoderna; kontor och verkstäder visas som ej tolkade och en kryssruta krävs
  const excluded = new Set(['95311', '95312', '25530'])
  assert.deepEqual(unresolvedTerms(p.terms, excluded).map(t => t.term), ['kontor', 'verkstäder'])
  const html = (confirmPartial: boolean) => renderToStaticMarkup(createElement(BranchPreview, {
    branches: p.branches, terms: p.terms, excluded, onToggle: () => {}, confirmPartial, onConfirmPartial: () => {} }))
  const text = html(false).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  assert.match(text, /Det här ingår inte i sökningen/)
  assert.match(text, /&quot;kontor&quot; – Kontor är en typ av arbetsplats/)
  // Tvetydiga ord med valbara branscher förklaras neutralt, inte i varningen
  assert.match(text, /Verkstäder omfattar flera branscher\. Markera de verksamheter du vill hitta\./)
  assert.doesNotMatch(text, /&quot;verkstäder&quot; –/)
  assert.match(text, /Sök ändå, bara på de valda branscherna/)
  // Väljer användaren en verkstadsbransch är ordet tolkat
  assert.deepEqual(unresolvedTerms(p.terms, new Set(['95311', '95312'])).map(t => t.term), ['kontor'])
  // Allt tolkat: ingen varning
  assert.deepEqual(unresolvedTerms([{ term: 'bageri', status: 'matched', codes: ['10710'] }], new Set()), [])
  // Sökningen stoppas i appen tills användaren godkänt (kontrolleras före anropet som drar krediter)
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  const gate = page.indexOf('unresolvedTerms(branchTerms, excludedSni).length && !confirmPartial')
  assert.ok(gate > 0 && gate < page.indexOf("fetch('/api/find-leads', {"), 'godkännandet kontrolleras före sökanropet')
})

test('SNI-förhandsvisning: breda ord med valbara branscher visas neutralt, utan varning och utan förval', async () => {
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(SNI_METAL)) : undefined)
  scb.clearScbCache()
  const render = (r: Awaited<ReturnType<typeof scb.interpretNaringsgrenar>>, excluded: Set<string>) => renderToStaticMarkup(createElement(BranchPreview, {
    branches: r.branches, terms: r.terms, excluded, onToggle: () => {}, confirmPartial: false, onConfirmPartial: () => {} }))
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  for (const [term, label] of [['metallbearbetning', 'Metallbearbetning'], ['tillverkningsföretag', 'Tillverkningsföretag'], ['industri', 'Industri']]) {
    const r = await scb.interpretNaringsgrenar([term])
    const excluded = defaultExcludedSni(r.branches)
    assert.ok(r.branches.length > 0 && r.branches.every(b => excluded.has(b.kod)), `${term}: inget förvalt`)
    const text = render(r, excluded)
    assert.match(text, new RegExp(`${label} omfattar flera branscher\\. Markera de verksamheter du vill hitta\\.`), term)
    assert.match(text, /markera de som passar/, term)
    assert.doesNotMatch(text, /Det här ingår inte i sökningen/, term)
  }
  // Ord som inte kan kopplas till en bransch ger fortfarande ett tydligt besked
  const unknown = await scb.interpretNaringsgrenar(['zzzbransch'])
  assert.match(render(unknown, new Set()), /Ingen bransch i SCB:s register matchar/)
  const mixed = await scb.interpretNaringsgrenar(['restaurang', 'zzzbransch'])
  assert.match(render(mixed, new Set()), /Det här ingår inte i sökningen.*zzzbransch/)
  scb.clearScbCache()
})

test('företagsprofil: "Vilka kunder vill du nå?" är ett flerradigt fält som "Vad säljer du?"', () => {
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  const field = page.slice(page.indexOf('<Field id="company-target"'), page.indexOf('<Field id="company-city"'))
  assert.match(field, /<textarea\s+id="company-target"/)
  assert.match(field, /rows=\{2\}/)
  assert.match(field, /aria-describedby="company-target-hint"/)
  assert.match(field, /targetAudience: e\.target\.value/)
})

test('SNI-förhandsvisning: förslagen markeras, och en sökning utan eget val använder bara de förvalda koderna', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-sni-forslag@example.se')
  override = path => (path === '/kodtabeller/naringsgrenkoder' ? new Response(JSON.stringify(REAL_SNI)) : undefined)
  const branches = load<typeof BranchesRoute>('@/app/api/find-leads/branches/route').GET
  const p = await (await branches(request(`/api/find-leads/branches?q=${encodeURIComponent('bagerier, konditorier och kaféer, boende')}`, { cookie }))).json()
  assert.deepEqual(p.branches.map((b: { kod: string; optional?: boolean }) => [b.kod, b.optional ?? false]),
    [['10710', false], ['47241', false], ['56110', false], ['87201', true], ['87202', true]])

  const searched: string[] = []
  override = path => {
    if (path === '/kodtabeller/naringsgrenkoder') return new Response(JSON.stringify(REAL_SNI))
    const sni = path.match(/naringsgren\/(\d+)/)?.[1]
    if (sni) searched.push(sni)
    return undefined
  }
  await findLeads(request('/api/find-leads', { body: { ...SEARCH, leadIndustry: 'bagerier, kaféer, boende' }, cookie }))
  assert.ok(searched.length > 0, 'SCB-sökningen gjordes')
  assert.ok(searched.every(k => !k.startsWith('872')), `inga vårdkoder i sökningen: ${searched.join(',')}`)
})

test('kodtabeller: ett nytt försök vid nätverksfel, inte vid HTTP-fel', async () => {
  let failures = 1
  override = path => {
    if (path === '/kodtabeller/kommunkoder' && failures-- > 0) throw Object.assign(new TypeError('fetch failed'), { name: 'TypeError' })
    return undefined
  }
  assert.equal((await scb.findKommun('Göteborg'))?.kod, '1480')
  scb.clearScbCache()
  override = path => (path === '/kodtabeller/kommunkoder' ? new Response('{}', { status: 500 }) : undefined)
  await assert.rejects(scb.findKommun('Göteborg'))
  assert.equal(fetchCalls.filter(u => u.endsWith('/kodtabeller/kommunkoder')).length, 3, '1 + 1 nytt försök, sedan 1 utan nytt försök')
})

test('leadkortet märker källa, AI-bedömning, beräknade värden och saknade uppgifter', () => {
  const base = { id: 'scb:1', name: 'Bageri AB', address: 'Storgatan 1, 521 41 Falköping', phone: '', website: '', email: null, rating: null,
    reviewCount: null, googleMapsUrl: '', source: 'SCB:s företagsregister', distanceKm: null, isBestMatch: false, matchReason: null,
    sourceId: 'scb' as const, industry: 'Detaljhandel med bröd', sizeClass: '5-9 anställda' }
  const text = (lead: object) => renderToStaticMarkup(createElement(LeadCard, { lead: lead as never })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const pending = text({ ...base, contactStatus: 'pending' })
  assert.match(pending, /Detaljhandel med bröd · 5-9 anställda på arbetsstället Källa: SCB/)
  assert.match(pending, /Hämtar kontaktuppgifter/)
  assert.ok(!/Ingen bekräftad webbplats/.test(pending), 'saknad webbplats visas först när uppslaget är klart')
  const loaded = text({ ...base, contactStatus: 'loaded', email: 'info@bageri.example', emailStatus: 'verified', emailSource: 'scb', phoneStatus: 'blocked',
    website: 'https://bageri.example/', websiteSource: 'website' })
  assert.match(loaded, /Telefon spärrad för marknadsföring/)
  assert.match(loaded, /info@bageri\.example Registrerad hos SCB/)
  assert.match(loaded, /Öppna hemsida ↗ Från företagets webbplats/)
  assert.match(text({ ...base, contactStatus: 'loaded', phone: '031-12 34 56', phoneStatus: 'verified', phoneSource: 'website' }), /031-12 34 56 Från företagets webbplats.*Ingen bekräftad webbplats/)
  assert.match(text({ ...base, contactStatus: 'loaded', phoneStatus: 'missing', emailStatus: 'missing' }), /Telefon saknas i registret.*E-post saknas i registret/)
  const google = text({ ...base, sourceId: 'google_places', source: 'Google Places', industry: null, sizeClass: null, matchReason: 'Nära centrum', distanceKm: 1.24 })
  assert.match(google, /AI-bedömning: Nära centrum/)
  assert.match(google, /≈ 1,2 km bort \(beräknat\)/)
  assert.ok(!/Källa: SCB|Registrerad hos SCB|Ingen bekräftad webbplats/.test(google))
})

test('webbplatskontroll: bara företagsdomäner, namn eller organisationsnummer måste matcha, inga gissade nummer', () => {
  assert.equal(websiteFromEmail('info@bageri.se'), 'https://bageri.se/')
  for (const e of ['anna@gmail.com', 'kalle@hotmail.se', 'x@telia.com', 'ogiltig', null]) assert.equal(websiteFromEmail(e), null, String(e))

  const page = '<footer>Systrarnas Konditori &amp; Bageri i Falköping AB, org.nr 559123-4567</footer>'
  assert.equal(pageMatchesCompany(page, 'Systrarnas Konditori & Bageri i Falköping AB', null), true, 'HTML-entiteter avkodas')
  assert.equal(pageMatchesCompany(page, 'Okänt namn', '165591234567'), true, 'organisationsnummer räcker')
  assert.equal(pageMatchesCompany('<h1>Mössebergsbagaren</h1>', 'Mössebergsbagaren Aktiebolag', null), true, 'bolagsform ignoreras')
  // Liknande namn blandas inte ihop
  assert.equal(pageMatchesCompany('<h1>Hamnen Bygg AB</h1>', 'Restaurang Hamnen AB', null), false)
  assert.equal(pageMatchesCompany('<h1>Restaurang Hamnen Norra</h1>', 'Restaurang Hamnen', '165560000001'), true)
  assert.equal(pageMatchesCompany('<p>Bar</p>', 'Bar', null), false, 'för korta namn räcker inte')

  assert.equal(extractPhone('<a href="tel:031-12 34 56">Ring</a>'), '031-12 34 56')
  assert.equal(extractPhone('<a href="tel:+46701234567">Ring</a>'), '+46701234567')
  assert.equal(extractPhone('<p>Ring 031-12 34 56</p>'), '031-12 34 56', 'nummer direkt efter Ring/Tel/Telefon')
  assert.equal(extractPhone('<p>Öppet 10–18. 031-12 34 56</p>'), null, 'nummer utan etikett tolkas inte')
  assert.equal(extractPhone('<a href="tel:+1 555 123 4567">US</a>'), null, 'bara svenska nummer')
})

test('radie: 10 km ger bara sökkommunen, 50 km även närliggande kommuner – närmast först', async () => {
  const near10 = await scb.kommunerWithinRadius({ kod: '1499', namn: 'Falköping' }, 10)
  assert.deepEqual(near10.map(k => k.kod), ['1499'])
  const near50 = await scb.kommunerWithinRadius({ kod: '1499', namn: 'Falköping' }, 50)
  assert.deepEqual(near50.map(k => k.namn), ['Falköping', 'Skövde'])
  assert.ok(near50[1].km > 20 && near50[1].km < 40, `Skövde ${near50[1].km} km`)
  assert.ok(!near50.some(k => k.kod === '1480'), 'Göteborg ligger över 50 km bort')

  const cookie = await createVerifiedUser(authRoute, 'scb-radie@example.se')
  const search = async (km: number) => (await (await findLeads(request('/api/find-leads', {
    body: { leadIndustry: 'restaurang', searchCity: 'Falköping', searchRadiusKm: km }, cookie,
  }))).json())
  const ten = await search(10)
  assert.deepEqual(ten.leads.map((l: { id: string }) => l.id), ['scb:1101', 'scb:1102'], 'exakt dubblett (1103) borttagen, annan adress (1102) behållen')
  assert.match(ten.message, /i Falköping kommun/)
  const fifty = await search(50)
  assert.deepEqual(fifty.leads.map((l: { id: string }) => l.id), ['scb:1101', 'scb:1102', 'scb:1201'], 'sökkommunen först, sedan grannkommunen')
  assert.match(fifty.message, /i Falköping och närliggande kommuner \(Skövde\)/)
  assert.equal(await creditsUsed('scb-radie@example.se'), 20, '10 krediter per sökning som tidigare')
})

test('webbplats: kontaktsidan kan bekräfta företaget, telefon efter "Tel:" godtas, orsak när inget bekräftas', async () => {
  WEBSITES['https://nyttbageri.example/'] = '<h1>Välkommen!</h1><p>Färskt bröd varje dag.</p>'
  WEBSITES['https://nyttbageri.example/kontakt'] = '<p>Nytt Bageri AB, org.nr 559000-1234</p><p>Tel: 0515-12 34 56</p>'
  const ok = await verifiedWebsite('info@nyttbageri.example', 'Nytt Bageri AB', '165590001234')
  assert.equal(ok.url, 'https://nyttbageri.example/')
  assert.equal(extractPhone('html' in ok ? ok.html : ''), '0515-12 34 56')

  // Liknande namn på en annan sida bekräftar inte
  WEBSITES['https://annat.example/'] = '<h1>Nytt Bageri Göteborg</h1>'
  assert.deepEqual(await verifiedWebsite('info@annat.example', 'Nytt Bageri Falköping AB', '165590009999'), { url: null, reason: 'not_confirmed' })
  // Gmail-adress: namnet prövas i stället (nyttbageri.se finns inte här); för kort namn ger ingen kandidat alls
  assert.deepEqual(await verifiedWebsite('info@gmail.com', 'Kvarnbergets Bröd AB', null), { url: null, reason: 'not_reachable' })
  assert.ok(fetchCalls.includes('https://kvarnbergetsbrod.se/') && fetchCalls.includes('https://www.kvarnbergetsbrod.se/'), 'även www. prövas')
  assert.deepEqual(await verifiedWebsite('info@gmail.com', 'AB', null), { url: null, reason: 'no_company_email' })
  assert.deepEqual(await verifiedWebsite('info@finnsinte.example', 'Nytt Bageri AB', null), { url: null, reason: 'not_reachable' })
  assert.equal(extractPhone('<p>Org.nr 559000-1234, Bankgiro 123-4567</p>'), null, 'organisations- och bankgironummer är inte telefon')
})

test('robots.txt följs: förbjudna sidor hämtas aldrig', async () => {
  WEBSITES['https://blockerad.example/robots.txt'] = 'User-agent: *\nDisallow: /'
  WEBSITES['https://blockerad.example/'] = '<p>Blockerad AB 556000-0000</p>'
  assert.equal(await robotsAllows('https://blockerad.example/'), false)
  assert.deepEqual(await verifiedWebsite('info@blockerad.example', 'Blockerad AB', '165560000000'), { url: null, reason: 'not_reachable' })
  assert.ok(!fetchCalls.includes('https://blockerad.example/'), 'startsidan hämtades inte')

  WEBSITES['https://delvis.example/robots.txt'] = 'User-agent: *\nDisallow: /kontakt\n\nUser-agent: ZoltraBot\nAllow: /'
  assert.equal(await robotsAllows('https://delvis.example/kontakt'), true, 'egen grupp för ZoltraBot gäller före *')
  WEBSITES['https://strikt.example/robots.txt'] = 'User-agent: *\nDisallow: /kontakt\nAllow: /kontakt/info'
  assert.equal(await robotsAllows('https://strikt.example/kontakt'), false)
  assert.equal(await robotsAllows('https://strikt.example/kontakt/info'), true, 'längsta regeln vinner')
  assert.equal(await robotsAllows('https://saknar-robots.example/'), true, 'ingen robots.txt: tillåtet')
})

test('webbplats från företagsnamn: organisationsnummer bekräftar, namn + ort är obekräftat, enbart namn avvisas', async () => {
  assert.deepEqual(websitesFromName('Mössebergsbagaren Aktiebolag'), ['https://mossebergsbagaren.se/'])
  assert.deepEqual(websitesFromName('Systrarnas Café AB'), ['https://systrarnascafe.se/', 'https://systrarnas-cafe.se/', 'https://systrarnas.se/'])
  // Inga kandidater för namn utan särskiljande ord: allmänna ord, ort eller bolagsform
  for (const name of ['Café Två AB', 'AB', 'FALKÖPING', 'Falköpings Krog', 'Bageri & Konditori AB']) assert.deepEqual(websitesFromName(name, 'Falköping'), [], name)

  WEBSITES['https://mossebergsbagaren.se/'] = '<footer>Mössebergsbagaren AB · Org.nr 556123-4567</footer>'
  const ok = await verifiedWebsite(null, 'Mössebergsbagaren Aktiebolag', '165561234567', 'Falköping')
  assert.equal('confidence' in ok && ok.confidence, 'verified')
  assert.equal('via' in ok && ok.via, 'name')

  // Namnbaserad adress: namn + ort räcker inte längre – bara organisationsnumret bekräftar
  WEBSITES['https://mossebergsbagaren.se/'] = '<h1>Mössebergsbagaren</h1><p>Bageri i Falköping</p>'
  assert.deepEqual(await verifiedWebsite(null, 'Mössebergsbagaren Aktiebolag', '165561234567', 'Falköping'), { url: null, reason: 'not_confirmed' })

  // SCB-kopplad e-postdomän: ett tydligt särskiljande namn räcker, även med å/ä/ö-varianter och utan bolagsform
  WEBSITES['https://mossebergsbagaren.se/'] = '<h1>MOSSEBERGSBAGAREN</h1><a href="tel:0515-123 45">Ring</a>'
  const viaEmail = await verifiedWebsite('info@mossebergsbagaren.se', 'Mössebergsbagaren Aktiebolag', '165561234567', 'Falköping')
  assert.equal('confidence' in viaEmail && viaEmail.confidence, 'verified')
  // Tvetydigt: kort eller allmänt ord räcker inte ens för SCB-kopplad domän
  WEBSITES['https://nyttbageri.example/'] = '<h1>Nytt Bageri Göteborg</h1>'
  assert.deepEqual(await verifiedWebsite('info@nyttbageri.example', 'Nytt Bageri Falköping AB', '165590009999', 'Falköping'), { url: null, reason: 'not_confirmed' })
})

test('kontaktrutten: namnbaserad webbplats kräver organisationsnummer; telefon bara från verifierad webbplats', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-namnwebb@example.se')
  const grant = await grantFor('scb-namnwebb@example.se')
  const contact = load<typeof ContactRoute>('@/app/api/find-leads/contact/route').POST
  const get = async (id: string) => (await contact(request('/api/find-leads/contact', { body: { id, grant }, cookie }))).json()

  // Skövde Restaurang: namnet saknar särskiljande ord (ort + bransch) – inga gissade adresser, inget hämtas
  const generic = await get('scb:1201')
  assert.deepEqual(generic.website, { value: null, status: 'missing', reason: 'no_company_email' })
  assert.ok(!fetchCalls.some(u => /skovde/.test(u)), 'ingen kandidat för ort + bransch')

  // Namnlösa Restaurangen AB (juridiskt namn): sidan med namn och ort men utan org.nr avvisas
  WEBSITES['https://namnlosarestaurangen.se/'] = '<h1>Namnlösa Restaurangen</h1><p>Göteborg</p><p>Telefon: 031-11 22 33</p>'
  const unsure = await get('scb:1007')
  assert.deepEqual(unsure.website, { value: null, status: 'missing', reason: 'not_confirmed' })
  assert.deepEqual(unsure.phone, { value: null, status: 'missing' }, 'telefon från overifierad sida används inte')

  // Med organisationsnumret på sidan: verifierad webbplats och telefon, källa webbplatsen
  WEBSITES['https://namnlosarestaurangen.se/'] = '<h1>Namnlösa Restaurangen AB</h1><p>Org.nr 556000-0007</p><p>Telefon: 031-11 22 33</p>'
  const ok = await get('scb:1007')
  assert.deepEqual(ok.website, { value: 'https://namnlosarestaurangen.se/', status: 'verified', source: 'website' })
  assert.deepEqual(ok.phone, { value: '031-11 22 33', status: 'verified', source: 'website', scope: 'company' })
})

// ─── E-post: allmän kontaktadress före funktionsadress ─────────────────────
test('e-postens sannolika användning: allmän, funktionsadress eller övrig', () => {
  for (const e of ['info@vadscnc.se', 'kontakt@x.se', 'Hello@x.com', 'hej@x.se', 'post@x.se', 'contact@x.com']) assert.equal(emailRole(e), 'general', e)
  for (const e of ['invoice@vadscnc.se', 'faktura@x.se', 'fakturor.inkommande@x.se', 'finance@jeeves.se', 'hr.enterpriseab@visma.com',
    'noreply@x.se', 'no-reply@x.se', 'ekonomi@x.se', 'lön@x.se', 'jobb@x.se', 'gdpr@x.se']) assert.equal(emailRole(e), 'function', e)
  for (const e of ['ceti@omicron.se', 'EMEA-GL@windriver.com', 'anna.svensson@x.se', 'boka@kvarnen.example', 'information.center@x.se', '', null]) {
    assert.equal(emailRole(e), 'other', String(e))
  }
})

test('e-post på webbplatsen: alla kandidater samlas, allmän adress väljs oavsett ordning, annars som tidigare', () => {
  const url = 'https://vadscnc.example/'
  const mail = (...addrs: string[]) => addrs.map(a => `<a href="mailto:${a}">${a}</a>`).join(' ')
  assert.equal(extractEmail(mail('invoice@vadscnc.example', 'info@vadscnc.example'), url), 'info@vadscnc.example')
  assert.equal(extractEmail(mail('info@vadscnc.example', 'invoice@vadscnc.example'), url), 'info@vadscnc.example')
  assert.equal(extractEmail(mail('hr@vadscnc.example', 'anna@vadscnc.example', 'kontakt@vadscnc.example'), url), 'kontakt@vadscnc.example')
  // Inga allmänna adresser: övrig adress före funktionsadress, annars den första (som tidigare)
  assert.equal(extractEmail(mail('faktura@vadscnc.example', 'anna@vadscnc.example'), url), 'anna@vadscnc.example')
  assert.equal(extractEmail(mail('anna@vadscnc.example', 'bo@vadscnc.example'), url), 'anna@vadscnc.example')
  assert.equal(extractEmail(mail('invoice@vadscnc.example'), url), 'invoice@vadscnc.example', 'bara en funktionsadress: den visas')
  // Adress i texten på egen domän räknas, främmande domän i texten och blockerade adresser räknas inte
  assert.deepEqual(extractEmails(`${mail('invoice@vadscnc.example')} Skriv till info@vadscnc.example eller sales@annan.example. logo@2x.png`, url),
    ['invoice@vadscnc.example', 'info@vadscnc.example'])
  assert.deepEqual(extractEmails(mail('Info@vadscnc.example', 'info@vadscnc.example'), url), ['Info@vadscnc.example'], 'dubbletter tas bort')
  assert.equal(extractEmail('<p>Ingen e-post här</p>', url), null)
  assert.equal(bestEmail([]), null)
})

test('kontaktlänkar från startsidan: bara interna http(s)-länkar på samma värd', () => {
  const html = `<a href="https://annan.example/kontakt">Kontakt (extern)</a>
    <a href="mailto:info@firma.example">Kontakta oss</a><a href="tel:0701">Kontakt</a><a href="javascript:void(0)">Kontakt</a>
    <a href="https://user:pw@firma.example/kontakt">Kontakt</a><a href="#kontakt">Kontakt</a>
    <a href="/om-oss/kontakta-oss">Hör av dig</a><a href="hitta-hit"><span>Kontakt</span></a><a href="/contact?lang=en#form">Contact</a>
    <a href="https://www.firma.example/kontakt">Kontakt på annan värd</a><a href="/om-oss">Om oss</a>`
  assert.deepEqual(contactLinks(html, 'https://firma.example/'),
    ['https://firma.example/om-oss/kontakta-oss', 'https://firma.example/hitta-hit', 'https://firma.example/contact?lang=en'])
  assert.deepEqual(contactLinks('<a href="https://annan.example/contact">Contact</a>', 'https://firma.example/'), [])
})

test('webbplatsen: kontaktsidan hittas via startsidans länk, extern kontaktlänk följs aldrig', async () => {
  WEBSITES['https://lankad.example/'] = '<h1>Länkad Teknik AB</h1><p>Org.nr 556000-0042</p><a href="/sv/kontakta-oss">Kontakta oss</a> <a href="mailto:faktura@lankad.example">Faktura</a>'
  WEBSITES['https://lankad.example/sv/kontakta-oss'] = '<a href="mailto:info@lankad.example">info@lankad.example</a> <a href="tel:036-12 34 56">036-12 34 56</a>'
  const site = await verifiedWebsite('faktura@lankad.example', 'Länkad Teknik AB', '165560000042', 'Jönköping')
  assert.equal(site.url, 'https://lankad.example/')
  assert.equal(site.url && extractEmail(site.html, site.url), 'info@lankad.example', 'allmän adress från kontaktsidan före startsidans fakturaadress')
  assert.ok(!fetchCalls.includes('https://lankad.example/kontakt'), 'högst en kontaktsida: den länkade')

  resetFetchCalls()
  WEBSITES['https://extern.example/'] = '<h1>Extern Länk AB</h1><p>Org.nr 556000-0043</p><a href="https://annan-doman.example/kontakt">Kontakt</a>'
  WEBSITES['https://annan-doman.example/kontakt'] = '<a href="mailto:info@annan-doman.example">Mejla</a>'
  const ext = await verifiedWebsite('info@extern.example', 'Extern Länk AB', '165560000043', 'Jönköping')
  assert.equal(ext.url, 'https://extern.example/')
  assert.ok(!fetchCalls.some(u => u.startsWith('https://annan-doman.example')), 'extern domän hämtas aldrig')
  assert.equal(ext.url && extractEmail(ext.html, ext.url), null)
})

test('kontaktrutten: funktionsadress hos SCB ersätts bara av en allmän adress från en bekräftad webbplats', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-funktionsadress@example.se')
  const grant = await grantFor('scb-funktionsadress@example.se')
  const contact = load<typeof ContactRoute>('@/app/api/find-leads/contact/route').POST
  // Arbetsställe 1001 (org.nr 556000-0001) med en annan registrerad e-post
  const lookup = async (epost: string) => {
    override = path => (path === '/arbetsstallen/1001/full'
      ? mockScbResponse(path).json().then(d => new Response(JSON.stringify({ ...d, epost })))
      : undefined)
    scb.clearScbCache()
    clearRobotsCache()
    return (await contact(request('/api/find-leads/contact', { body: { id: 'scb:1001', grant }, cookie }))).json()
  }
  const site = (domain: string, body: string) => { WEBSITES[`https://${domain}/`] = `<h1>Restaurang Hamnen AB</h1><p>Org.nr 556000-0001</p>${body}` }

  // Vads CNC: invoice@ hos SCB, info@ på webbplatsen
  site('vadscnc.example', '<a href="mailto:invoice@vadscnc.example">Faktura</a> <a href="mailto:info@vadscnc.example">Info</a>')
  const vads = await lookup('invoice@vadscnc.example')
  assert.deepEqual(vads.email, { value: 'info@vadscnc.example', status: 'verified', source: 'website', scope: 'company', registeredValue: 'invoice@vadscnc.example' })

  // Forterro: finance@ hos SCB, allmän adress på den bekräftade webbplatsen
  site('jeeves.example', '<p>Kontakta oss på kontakt@jeeves.example</p>')
  assert.deepEqual((await lookup('finance@jeeves.example')).email,
    { value: 'kontakt@jeeves.example', status: 'verified', source: 'website', scope: 'company', registeredValue: 'finance@jeeves.example' })

  // Visma: HR-adress hos SCB och ingen bättre adress på webbplatsen – SCB:s adress behålls
  site('visma.example', '<a href="mailto:sales@visma.example">Sälj</a>')
  assert.deepEqual((await lookup('hr.enterpriseab@visma.example')).email, { value: 'hr.enterpriseab@visma.example', status: 'verified', source: 'scb', scope: 'workplace' })

  // Omicron Ceti: en vanlig SCB-adress ersätts aldrig av en annan adress på webbplatsen
  site('omicron.example', '<a href="mailto:ceti@omicron.example">Mejla</a>')
  assert.deepEqual((await lookup('info@omicron.example')).email, { value: 'info@omicron.example', status: 'verified', source: 'scb', scope: 'workplace' })
  site('omicron.example', '<a href="mailto:info@omicron.example">Mejla</a>')
  assert.deepEqual((await lookup('ceti@omicron.example')).email, { value: 'ceti@omicron.example', status: 'verified', source: 'scb', scope: 'workplace' })

  // Webbplats som inte kan kopplas till företaget: SCB:s funktionsadress behålls
  WEBSITES['https://osaker.example/'] = '<h1>Helt Annat Företag</h1><a href="mailto:info@osaker.example">Info</a>'
  const unsure = await lookup('faktura@osaker.example')
  assert.equal(unsure.website.reason, 'not_confirmed')
  assert.deepEqual(unsure.email, { value: 'faktura@osaker.example', status: 'verified', source: 'scb', scope: 'workplace' })
  override = null
})

test('leadkortet: källa som registrerad hos SCB eller från webbplatsen, funktionsadress märks neutralt', () => {
  const base = { id: 'scb:1', name: 'Visma Enterprise AB', address: 'Storgatan 1', phone: '', website: '', rating: null, reviewCount: null, googleMapsUrl: '',
    source: 'SCB:s företagsregister', distanceKm: null, isBestMatch: false, matchReason: null, sourceId: 'scb' as const, industry: null, sizeClass: null, contactStatus: 'loaded' }
  const text = (lead: object) => renderToStaticMarkup(createElement(LeadCard, { lead: lead as never })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  const hr = text({ ...base, email: 'hr.enterpriseab@visma.com', emailStatus: 'verified', emailSource: 'scb', emailScope: 'workplace' })
  assert.match(hr, /hr\.enterpriseab@visma\.com Registrerad hos SCB Kan vara en faktura- eller funktionsadress/)
  const info = text({ ...base, email: 'info@vadscnc.se', emailStatus: 'verified', emailSource: 'website', emailScope: 'company' })
  assert.match(info, /info@vadscnc\.se Från företagets webbplats · gäller företaget/)
  assert.doesNotMatch(info, /funktionsadress/)
  // Inget i kortet påstår att e-postadressen är kontrollerad eller levereras
  assert.doesNotMatch(hr + info, /[Vv]erifierad/)
})

// DNS i testerna: bara de angivna värdnamnen finns (som i setup.ts annars: allt utom "intern" är publikt)
const defaultResolver = async (host: string) => [/intern/.test(host) ? '10.0.0.5' : '93.184.216.34']
const onlyHosts = (hosts: string[]) => setResolverForTests(async host => (hosts.includes(host) ? ['93.184.216.34'] : []))

test('domänkandidater från namnet: utan bolagsform, ort och småord, högst fyra', () => {
  assert.deepEqual(websitesFromName('Konditori Napoleon i Jönköping AB', 'Jönköping'),
    ['https://konditorinapoleonijonkoping.se/', 'https://konditorinapoleon.se/', 'https://konditori-napoleon.se/', 'https://napoleon.se/'])
  assert.deepEqual(websitesFromName('Centralbageriet i Huskvarna AB', 'Huskvarna'), ['https://centralbagerietihuskvarna.se/', 'https://centralbageriet.se/'])
  assert.deepEqual(websitesFromName('Gilberts Konditori AB', 'Jönköping'), ['https://gilbertskonditori.se/', 'https://gilberts-konditori.se/', 'https://gilberts.se/'])
  assert.deepEqual(websitesFromName('Konditori Rosetten AB', 'Jönköping'), ['https://konditorirosetten.se/', 'https://konditori-rosetten.se/', 'https://rosetten.se/'])
  for (const name of ['Bageri i Jönköping AB', 'Konditori & Café AB', 'Jönköpings Bageri AB']) assert.deepEqual(websitesFromName(name, 'Jönköping'), [], name)
  assert.ok(websitesFromName('Stora Gamla Konditori Napoleon Rosetten i Gränna AB', 'Gränna').length <= 4)
})

test('gissad webbplats: organisationsnummer, eller namn + SCB-uppgift; liknande namn och domäner avvisas', async () => {
  const attrs = { street: 'Östra Storgatan 7', postNr: '553 20', postOrt: 'Jönköping', phone: '036-12 34 56' }
  try {
    onlyHosts(['gilberts-konditori.se', 'gilberts.se'])
    // Rätt företag: namnet och postnummer + ort som hos SCB
    WEBSITES['https://gilberts-konditori.se/'] = '<h1>Gilberts Konditori</h1><p>Besök oss: 553 20 Jönköping</p><a href="mailto:hej@gilberts-konditori.se">Mejla</a>'
    const ok = await verifiedWebsite(null, 'Gilberts Konditori AB', '165560001234', 'Jönköping', attrs)
    assert.equal(ok.url, 'https://gilberts-konditori.se/')
    assert.equal('evidence' in ok && ok.evidence, 'name+postal')
    assert.ok(!fetchCalls.some(u => u.startsWith('https://gilbertskonditori.se')), 'domän som inte finns i DNS hämtas aldrig')

    // Namnet ensamt räcker inte för en gissad domän
    WEBSITES['https://gilberts-konditori.se/'] = '<h1>Gilberts Konditori</h1><p>Välkommen!</p>'
    WEBSITES['https://gilberts.se/'] = '<h1>Gilberts</h1><p>Storgatan 1, 111 22 Stockholm</p>'
    assert.deepEqual(await verifiedWebsite(null, 'Gilberts Konditori AB', '165560001234', 'Jönköping', attrs), { url: null, reason: 'not_confirmed' })

    // Liknande domän med annat företag på SCB:s adress: namnet stämmer inte – avvisas
    WEBSITES['https://gilberts-konditori.se/'] = '<h1>Gilberts Bygg</h1><p>Östra Storgatan 7, 553 20 Jönköping</p>'
    assert.deepEqual(await verifiedWebsite(null, 'Gilberts Konditori AB', '165560001234', 'Jönköping', attrs), { url: null, reason: 'not_confirmed' })

    // Samma namn i en annan stad (annan adress och telefon): avvisas
    onlyHosts(['napoleon.se'])
    WEBSITES['https://napoleon.se/'] = '<h1>Konditori Napoleon</h1><p>Drottninggatan 2, 411 14 Göteborg</p><p>Tel: 031-77 88 99</p>'
    assert.deepEqual(await verifiedWebsite(null, 'Konditori Napoleon i Jönköping AB', '165560005678', 'Jönköping', attrs), { url: null, reason: 'not_confirmed' })
    // Samma sida med SCB:s telefonnummer (annan formatering) styrker företaget
    WEBSITES['https://napoleon.se/'] = '<h1>Konditori Napoleon</h1><p>Ring +46 36 12 34 56</p>'
    const phone = await verifiedWebsite(null, 'Konditori Napoleon i Jönköping AB', '165560005678', 'Jönköping', attrs)
    assert.equal('evidence' in phone && phone.evidence, 'name+phone')
    // Gatuadress med nummer styrker också
    WEBSITES['https://napoleon.se/'] = '<h1>Konditori Napoleon</h1><p>Östra Storgatan 7</p>'
    const street = await verifiedWebsite(null, 'Konditori Napoleon i Jönköping AB', '165560005678', 'Jönköping', attrs)
    assert.equal('evidence' in street && street.evidence, 'name+address')
    // Organisationsnumret räcker ensamt
    WEBSITES['https://napoleon.se/'] = '<footer>Org.nr 556000-5678</footer>'
    const org = await verifiedWebsite(null, 'Konditori Napoleon i Jönköping AB', '165560005678', 'Jönköping', attrs)
    assert.equal('evidence' in org && org.evidence, 'orgnr')

    // Inga gissade domäner finns: egen orsak, och inga sidor hämtas
    onlyHosts([])
    resetFetchCalls()
    assert.deepEqual(await verifiedWebsite(null, 'Konditori Rosetten AB', null, 'Jönköping', attrs), { url: null, reason: 'no_domain' })
    assert.equal(fetchCalls.length, 0)
  } finally {
    setResolverForTests(defaultResolver)
    for (const url of ['https://gilberts-konditori.se/', 'https://gilberts.se/', 'https://napoleon.se/']) delete WEBSITES[url]
  }
})

test('SCB-uppgift på sidan: adress med nummer, postnummer + ort eller telefon – inte delar av dem', () => {
  const attrs = { street: 'Storgatan 1', postNr: '55320', postOrt: 'Jönköping', phone: '036-12 34 56' }
  assert.equal(scbAttributeMatch('<p>Storgatan 1, Jönköping</p>', attrs), 'address')
  assert.equal(scbAttributeMatch('<p>Storgatan 12</p>', attrs), null, 'annat husnummer')
  assert.equal(scbAttributeMatch('<p>553 20 JÖNKÖPING</p>', attrs), 'postal')
  assert.equal(scbAttributeMatch('<p>553 20 Huskvarna</p>', attrs), null, 'postnummer med annan ort')
  assert.equal(scbAttributeMatch('<p>Tel 036-123456</p>', attrs), 'phone')
  assert.equal(scbAttributeMatch('<p>Tel 036-123457</p>', attrs), null)
  assert.equal(scbAttributeMatch('<p>Jönköping</p>', attrs), null, 'bara orten räcker aldrig')
  assert.equal(scbAttributeMatch('<p>Box 12</p>', { street: 'Box 12' }), null, 'boxadress är ingen gatuadress')
  assert.equal(scbAttributeMatch('<p>Storgatan</p>', { street: 'Storgatan' }), null, 'gata utan nummer räcker inte')
})

test('kontaktrutten: orsakskoder, namn + adress bekräftar, tillfälliga SCB-fel ger 503 med Retry-After utan nytt SCB-anrop', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-orsak@example.se')
  const grant = await grantFor('scb-orsak@example.se')
  const contact = load<typeof ContactRoute>('@/app/api/find-leads/contact/route').POST
  const get = async (id: string) => {
    const res = await contact(request('/api/find-leads/contact', { body: { id, grant }, cookie }))
    return { status: res.status, retryAfter: res.headers.get('retry-after'), body: await res.json() }
  }
  // Namnlösa Restaurangen (testdata: Testgatan 7, 411 01 Göteborg): namn + SCB:s gatuadress bekräftar den gissade domänen
  WEBSITES['https://namnlosarestaurangen.se/'] = '<h1>Namnlösa Restaurangen</h1><p>Testgatan 7, Göteborg</p><p>Telefon: 031-11 22 33</p>'
  try {
    const ok = (await get('scb:1007')).body
    assert.deepEqual(ok.website, { value: 'https://namnlosarestaurangen.se/', status: 'verified', source: 'website' })
    assert.deepEqual(ok.phone, { value: '031-11 22 33', status: 'verified', source: 'website', scope: 'company' })
  } finally {
    delete WEBSITES['https://namnlosarestaurangen.se/']
  }

  // SCB svarar 429 med kort väntetid: 503 med Retry-After, och servern försöker inte själv igen
  resetFetchCalls()
  override = path => (path === '/arbetsstallen/1001/full' ? new Response('{}', { status: 429, headers: { 'Retry-After': '5' } }) : undefined)
  const limited = await get('scb:1001')
  assert.equal(limited.status, 503)
  assert.equal(limited.retryAfter, '5')
  assert.equal(limited.body.reason, 'temporary')
  assert.equal(fetchCalls.filter(u => u.endsWith('/arbetsstallen/1001/full')).length, 1, 'inget nytt SCB-anrop på servern')
  // Serverfel utan Retry-After: tillfälligt, ingen väntetid anges
  override = path => (path === '/arbetsstallen/1001/full' ? new Response('{}', { status: 502 }) : undefined)
  const down = await get('scb:1001')
  assert.equal(down.status, 503)
  assert.equal(down.retryAfter, null)
  // Bestående fel (nyckeln avvisas): 502 och ingen uppmaning att försöka igen
  override = path => (path === '/arbetsstallen/1001/full' ? new Response('{}', { status: 401 }) : undefined)
  const denied = await get('scb:1001')
  assert.equal(denied.status, 502)
  assert.equal(denied.body.reason, 'source_error')
  assert.equal(denied.retryAfter, null)
})

test('nytt försök i gränssnittet: högst ett, bara vid 429/503 och kort Retry-After', () => {
  assert.equal(contactRetryDelayMs(503, null, 0), 3000)
  assert.equal(contactRetryDelayMs(429, '5', 0), 5000)
  assert.equal(contactRetryDelayMs(429, '0', 0), 1000)
  assert.equal(contactRetryDelayMs(429, '418', 0), null, 'lång spärr hos SCB: inget nytt försök')
  assert.equal(contactRetryDelayMs(503, '5', 1), null, 'aldrig mer än ett nytt försök')
  for (const status of [400, 401, 404, 500, 502]) assert.equal(contactRetryDelayMs(status, '1', 0), null, String(status))
})

test('leadkortet: orsak när webbplats saknas, tillfälligt fel skiljs från uppgifter som inte lämnas ut', () => {
  const base = { id: 'scb:1', name: 'Bageri AB', address: '', phone: '', website: '', email: null, rating: null, reviewCount: null, googleMapsUrl: '',
    source: 'SCB:s företagsregister', distanceKm: null, isBestMatch: false, matchReason: null, sourceId: 'scb' as const }
  const text = (lead: object) => renderToStaticMarkup(createElement(LeadCard, { lead: lead as never })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  assert.match(text({ ...base, contactStatus: 'failed' }), /kunde inte hämtas just nu – försök igen senare/)
  assert.match(text({ ...base, contactStatus: 'unavailable' }), /lämnas inte ut/)
  assert.match(text({ ...base, contactStatus: 'loaded', phoneStatus: 'missing', emailStatus: 'missing', websiteReason: 'not_confirmed' }),
    /Telefon saknas i registret.*E-post saknas i registret.*Webbplats hittad men inte bekräftad som företagets/)
  assert.match(text({ ...base, contactStatus: 'loaded', websiteReason: 'no_domain' }), /Ingen webbplats hittad/)
  assert.match(text({ ...base, contactStatus: 'loaded', websiteReason: 'not_reachable' }), /Webbplatsen svarade inte/)
})

test('samma företag: exakta dubbletter bort, arbetsställen på olika adresser kvar med antal; webbplatsens nummer märks som företagsnivå', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-dubbletter@example.se')
  const data = await (await findLeads(request('/api/find-leads', { body: { leadIndustry: 'restaurang', searchCity: 'Falköping', searchRadiusKm: 10 }, cookie }))).json()
  type Lead = { id: string; orgNr: string | null; workplaceCount: number | null; address: string }
  const leads = data.leads as Lead[]
  assert.deepEqual(leads.map(l => [l.id, l.orgNr, l.workplaceCount]), [['scb:1101', '556000-1101', 2], ['scb:1102', '556000-1101', 2]])
  assert.notEqual(leads[0].address, leads[1].address)
  assert.equal(await creditsUsed('scb-dubbletter@example.se'), 10)

  // Enskilt arbetsställe utan andra i sökområdet: inget antal visas
  const goteborg = await (await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))).json()
  assert.ok(goteborg.leads.every((l: Lead) => l.workplaceCount === 1))

  const card = (lead: object) => renderToStaticMarkup(createElement(LeadCard, { lead: { id: 'scb:1101', name: 'Falköpings Krog', address: 'Storgatan 1',
    phone: '', website: '', email: null, rating: null, reviewCount: null, googleMapsUrl: '', source: 'SCB', distanceKm: null, isBestMatch: false,
    matchReason: null, sourceId: 'scb', ...lead } as never })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  assert.match(card({ workplaceCount: 3, orgNr: '556000-1101' }), /3 arbetsställen för samma företag i sökområdet/)
  assert.ok(!/arbetsställen för samma/.test(card({ workplaceCount: 1 })))
  const scoped = card({ contactStatus: 'loaded', phone: '0515-11 22 33', phoneStatus: 'verified', phoneSource: 'website', phoneScope: 'company',
    email: 'krog@falkoping.example', emailStatus: 'verified', emailSource: 'scb', emailScope: 'workplace' })
  assert.match(scoped, /0515-11 22 33 Från företagets webbplats · gäller företaget/)
  assert.match(scoped, /krog@falkoping\.example Registrerad hos SCB(?! · gäller företaget)/)
})

test('valt lead identifieras med id: två arbetsställen med samma namn ger rätt adress i mejlets leadkontext', () => {
  const base = { phone: '', website: '', email: null, rating: null, reviewCount: null, googleMapsUrl: '', source: 'SCB:s företagsregister', sourceId: 'scb' as const, distanceKm: null, isBestMatch: false, matchReason: null }
  const leads: LeadResult[] = [
    { ...base, id: 'scb:2001', name: 'Pizzeria Kedjan AB', address: 'Storgatan 1, 411 01 Göteborg', phone: '031-111 11 11' },
    { ...base, id: 'scb:2002', name: 'Pizzeria Kedjan AB', address: 'Hamngatan 9, 431 30 Mölndal', phone: '031-222 22 22' },
  ]
  const chosen = findSelectedLead(leads, 'scb:2002', 'Pizzeria Kedjan AB')
  assert.equal(chosen?.id, 'scb:2002')
  const context = buildLeadContext(chosen)
  assert.match(context, /Hamngatan 9/)
  assert.ok(!context.includes('Storgatan 1'), 'inget från det andra arbetsstället')
  // Telefonnummer skickas aldrig till AI:n (dataminimering)
  assert.ok(!context.includes('031-222 22 22') && !context.includes('031-111 11 11'))
  // Ändrat mottagarnamn eller inget val: ingen leadkontext alls (aldrig ett annat företag)
  assert.equal(findSelectedLead(leads, 'scb:2002', 'Ett annat företag AB'), undefined)
  assert.equal(findSelectedLead(leads, null, 'Pizzeria Kedjan AB'), undefined)
  assert.equal(buildLeadContext(undefined), '')
})

test('valt lead: branschfältet får företagets SCB-bransch, inte hela sökningens målgrupp', () => {
  const base = { phone: '', website: '', email: null, rating: null, reviewCount: null, googleMapsUrl: '', source: 'SCB:s företagsregister', sourceId: 'scb' as const, distanceKm: null, isBestMatch: false, matchReason: null, address: '' }
  const bygg: LeadResult = { ...base, id: 'scb:3001', name: 'Thomas Claesson Bygg AB', industry: 'Byggande av bostadshus och andra byggnader' }
  assert.equal(prospectIndustryFor(bygg, 'byggföretag, elektriker'), 'Byggande av bostadshus och andra byggnader')
  // Utan SCB-bransch: ett enda sökord används, en bred målgrupp med flera branscher används inte
  const utan: LeadResult = { ...bygg, industry: null }
  assert.equal(prospectIndustryFor(utan, 'byggföretag'), 'byggföretag')
  assert.equal(prospectIndustryFor(utan, 'byggföretag, elektriker'), '')
  assert.equal(prospectIndustryFor(utan, 'bageri och kafé'), '')
  const google: LeadResult = { ...base, id: 'g:1', name: 'Kafé X', sourceId: 'google_places', source: 'Google Places' }
  assert.equal(prospectIndustryFor(google, ' kafé '), 'kafé')
})

test('SCB-resultat: ingen "Bästa matchningen" och sorteringstexten beskriver faktisk sortering', () => {
  const base = { id: 'scb:3001', name: 'Kafé Exempel AB', address: 'Storgatan 1', phone: '', website: '', email: null, rating: null, reviewCount: null,
    googleMapsUrl: '', source: 'SCB', distanceKm: null, matchReason: null }
  const text = (lead: object) => renderToStaticMarkup(createElement(LeadCard, { lead: { ...base, ...lead } as never })).replace(/<[^>]+>/g, ' ')
  // Även en äldre sparad sökning med flaggan satt visar ingen märkning för SCB
  assert.ok(!/Bästa matchningen/.test(text({ sourceId: 'scb', isBestMatch: true })))
  // Google Places rankas av AI och behåller märkningen
  assert.match(text({ sourceId: 'google_places', isBestMatch: true, matchReason: 'Nära centrum' }), /Bästa matchningen/)
  assert.equal(sources.sourcePolicy('scb').sortLabel, 'Sorterade efter närmaste kommun, sedan 1–49 anställda, 50+, 0 anställda och okänd storlek')
  assert.equal(sources.sourcePolicy('google_places').sortLabel, 'Sorterade efter relevans')
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  assert.ok(page.includes('sourcePolicy(leadResults[0].sourceId).sortLabel') && !page.includes('Störst först'))
})

test('leadkontext: registeruppgifter som fakta, webbplatsen märkt med källa – aldrig e-post eller telefon', () => {
  const lead: LeadResult = { id: 'scb:3002', name: 'Bygg Exempel AB', address: 'Industrivägen 2, 521 40 Falköping', sourceId: 'scb',
    source: 'SCB:s företagsregister', rating: null, reviewCount: null, googleMapsUrl: '', distanceKm: null, isBestMatch: false, matchReason: null,
    industry: 'Byggande av bostadshus', sizeClass: '5-9 anställda', contactStatus: 'loaded',
    phone: '0515-12 34 56', phoneStatus: 'verified', phoneSource: 'scb', phoneScope: 'workplace',
    email: 'info@bygg.example', emailStatus: 'verified', emailSource: 'website', emailScope: 'company',
    website: 'https://bygg.example', websiteStatus: 'unconfirmed', websiteSource: 'website' }
  const context = buildLeadContext(lead)
  assert.match(context, /^- Bygg Exempel AB \| Industrivägen 2, 521 40 Falköping$/m)
  assert.match(context, /Bransch: Byggande av bostadshus \(enligt SCB:s företagsregister\)/)
  assert.match(context, /Storlek: 5-9 anställda \(enligt SCB:s företagsregister\)/)
  // Dataminimering: e-postadress och telefonnummer behövs inte för mejlets innehåll
  assert.ok(!/Telefon|0515-12 34 56|E-post|info@bygg\.example/.test(context), 'ingen e-post eller telefon i leadkontexten')
  assert.match(context, /Webbplats: https:\/\/bygg\.example \(från företagets webbplats, gäller företaget, inte nödvändigtvis detta arbetsställe, obekräftad, kan tillhöra ett annat företag\)$/m)
  // Utan status räknas webbplatsen aldrig som bekräftad
  assert.match(buildLeadContext({ ...lead, websiteStatus: undefined }), /Webbplats: .*obekräftad/)
  // Google Places: källan anges, och inte heller här skickas telefon eller e-post
  const google = buildLeadContext({ ...lead, sourceId: 'google_places', source: 'Google Places', industry: null, sizeClass: null, rating: 4.5, reviewCount: 12, email: 'info@bygg.example' })
  assert.match(google, /Webbplats: https:\/\/bygg\.example \(enligt Google Places, gäller företaget\)/)
  assert.match(google, /Betyg på Google: 4\.5 \(12 omdömen\)/)
  assert.ok(!/Telefon|0515|E-post|@/.test(google))
  assert.ok(!/SCB/.test(google))
})

test('sparat lead får kontaktuppgifterna när de hämtats efteråt; tomma värden skriver inte över', async () => {
  const leadsRoute = load<typeof LeadsRoute>('@/app/api/leads/route')
  const cookie = await createVerifiedUser(authRoute, 'scb-sparad-sen@example.se')
  const lead = { name: 'Café Kvarnen (testdata)', placeId: 'scb:1002', address: 'Kvarngatan 2', source: 'scb' }
  // Sparas medan kontaktuppgifterna hämtas: utan telefon och e-post
  assert.equal((await leadsRoute.POST(request('/api/leads', { body: { ...lead, email: '', phone: '' }, cookie }))).status, 201)
  // Klienten sparar igen när uppgifterna kommit (samma id)
  const updated = await leadsRoute.POST(request('/api/leads', { body: { ...lead, email: 'boka@kvarnen.example', phone: '031-123 45 67', website: 'https://kvarnen.example/' }, cookie }))
  assert.equal(updated.status, 201)
  // Ett senare sparande utan uppgifter tar inte bort dem
  await leadsRoute.POST(request('/api/leads', { body: { ...lead, email: '', phone: '', address: '' }, cookie }))
  const saved = (await (await leadsRoute.GET(request('/api/leads', { cookie }))).json()).leads as { email: string; phone: string; website: string; address: string }[]
  assert.equal(saved.length, 1, 'samma arbetsställe sparas en gång')
  assert.deepEqual([saved[0].email, saved[0].phone, saved[0].website, saved[0].address], ['boka@kvarnen.example', '031-123 45 67', 'https://kvarnen.example/', 'Kvarngatan 2'])

  // Klientens urval: bara leads som sparades under hämtningen och nu har fått uppgifterna
  const pending = new Set(['scb:1002', 'scb:1005'])
  const results = [{ id: 'scb:1002', contactStatus: 'loaded' }, { id: 'scb:1005', contactStatus: 'pending' }, { id: 'scb:1001', contactStatus: 'loaded' }] as LeadResult[]
  assert.deepEqual(enrichedAfterSave(results, pending).map(l => l.id), ['scb:1002'])
})

test('tidsgräns för hela sökningen: avbryts före maxDuration med 504, krediterna återförs och låset släpps', async () => {
  const { withDeadline, SearchTimeoutError } = load<typeof ScbSearch>('@/lib/leads/scbSearch')
  assert.equal(await withDeadline(Promise.resolve('klar'), 1000), 'klar')
  await assert.rejects(withDeadline(new Promise(() => {}), 5), SearchTimeoutError)
  await assert.rejects(withDeadline(Promise.resolve('för sent'), 0), SearchTimeoutError)

  const cookie = await createVerifiedUser(authRoute, 'scb-deadline@example.se')
  // Tidigare förbrukning: en genomförd sökning (10 krediter, 1 sökning) påverkas inte av den avbrutna
  assert.equal((await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))).status, 200)
  assert.deepEqual(await usageOf('scb-deadline@example.se'), { credits: 10, searches: 1 })
  // SCB:s listor svarar långsamt (som vid hög last); sökningens tidsgräns sätts kort i testet
  override = path => path.startsWith('/arbetsstallen/') && path.includes('limit=')
    ? new Promise(resolve => setTimeout(() => resolve(mockScbResponse(path)), 400))
    : undefined
  process.env.ZOLTRA_SCB_SEARCH_DEADLINE_MS = '150'
  const original = console.error
  console.error = () => {}
  try {
    const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
    assert.equal(res.status, 504)
    assert.equal((await res.json()).error, 'Sökningen tog för lång tid och avbröts. Inga krediter eller leadsökningar har förbrukats. Prova en mindre radie eller färre branscher.')
  } finally {
    console.error = original
    delete process.env.ZOLTRA_SCB_SEARCH_DEADLINE_MS
  }
  assert.deepEqual(await usageOf('scb-deadline@example.se'), { credits: 10, searches: 1 }, 'exakt den avbrutna reservationen återförd')
  // Den avbrutna sökningen håller inte kvar låset: nästa sökning går igenom
  override = null
  await new Promise(resolve => setTimeout(resolve, 500))
  const next = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
  assert.equal(next.status, 200)
  assert.deepEqual(await usageOf('scb-deadline@example.se'), { credits: 20, searches: 2 })
})

test('tidsgräns med misslyckad återföring: inget löfte om återförda krediter, felet loggas och ingen andra återföring', async () => {
  const email = 'scb-deadline-fel@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  // Förbrukningsraden försvinner efter reservationen, så återföringen kan inte bekräftas av databasen
  override = path => path.startsWith('/arbetsstallen/') && path.includes('limit=')
    ? db.query('DELETE FROM usage_counters WHERE user_id = (SELECT id FROM users WHERE email = $1)', [email])
      .then(() => new Promise<Response>(resolve => setTimeout(() => resolve(mockScbResponse(path)), 400)))
    : undefined
  process.env.ZOLTRA_SCB_SEARCH_DEADLINE_MS = '150'
  const logged: string[] = []
  const original = console.error
  console.error = (...args: unknown[]) => { logged.push(args.map(String).join(' ')) }
  try {
    const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
    assert.equal(res.status, 504)
    const { error } = await res.json()
    assert.equal(error, 'Sökningen tog för lång tid och avbröts. Krediterna kunde inte återföras automatiskt. Kontakta oss så rättar vi det.')
    assert.doesNotMatch(error, /Inga krediter/)
  } finally {
    console.error = original
    delete process.env.ZOLTRA_SCB_SEARCH_DEADLINE_MS
  }
  // En återföring försöktes (förbrukningsraden saknas), ingen andra i finally
  assert.equal(logged.filter(l => l.includes('Kunde inte återföra krediter')).length, 1, 'högst en återföring per reservation')
  assert.ok(logged.some(l => l.includes('SCB-sökningen avbröts: krediterna kunde inte återföras')))
  await new Promise(resolve => setTimeout(resolve, 500))
})

test('SCB-takt över alla serverinstanser: högst 4 anrop inom varje sekund, även vid fönstergränser', async () => {
  process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '220'
  const times: number[] = []
  override = path => { if (path.endsWith('/count')) times.push(Date.now()); return undefined }
  try {
    // Två "instanser": den lokala takten nollställs mellan omgångarna, bara databasen är gemensam
    const burst = () => Promise.all(Array.from({ length: 4 }, () => scb.scbGet('/arbetsstallen/kommun/1480/count')))
    const first = burst()
    scb.clearScbCache()
    await Promise.all([first, burst()])
    assert.equal(times.length, 8)
    times.sort((a, b) => a - b)
    // Fem anrop i följd spänner alltid över mer än en sekund (SCB tillåter 5/s; marginal för nätverkets variation)
    for (let i = 0; i + 4 < times.length; i++) assert.ok(times[i + 4] - times[i] > 1000, `5 anrop på ${times[i + 4] - times[i]} ms`)
  } finally {
    process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '0'
  }
})

test('SCB-fel klassas i loggen: egen takt, SCB:s 429, nyckel nekad, tidsgräns, nätverk och serverfel', async () => {
  const { ScbError, scbErrorKind } = scb
  assert.equal(scbErrorKind(new ScbError(429, 'SCB svarade 429', '/arbetsstallen/1/full')), 'rate_limited')
  assert.equal(scbErrorKind(new ScbError(401, 'SCB svarade 401')), 'auth')
  assert.equal(scbErrorKind(new ScbError(403, 'SCB svarade 403')), 'auth')
  assert.equal(scbErrorKind(new ScbError(0, 'SCB svarade inte: tidsgräns 15 s')), 'timeout')
  assert.equal(scbErrorKind(new ScbError(0, 'SCB svarade inte: nätverksfel (TypeError)')), 'network')
  assert.equal(scbErrorKind(new ScbError(0, 'SCB_API_KEY saknas')), 'config')
  assert.equal(scbErrorKind(new ScbError(503, 'SCB svarade 503')), 'server_error')
  assert.equal(scbErrorKind(new ScbError(400, 'SCB svarade 400')), 'http_error')
  assert.equal(scbErrorKind(new Error('annat')), 'internal')

  // Kontaktrutten loggar orsaken (utan namn, nummer eller nyckel)
  const cookie = await createVerifiedUser(authRoute, 'scb-felorsak@example.se')
  const grant = await grantFor('scb-felorsak@example.se')
  const contact = load<typeof ContactRoute>('@/app/api/find-leads/contact/route').POST
  const logged: unknown[] = []
  const info = console.info, error = console.error
  console.info = (...args: unknown[]) => { logged.push(args) }
  console.error = () => {}
  try {
    for (const [status, kind] of [[429, 'rate_limited'], [403, 'auth'], [500, 'server_error']] as const) {
      override = p => (p === '/arbetsstallen/1001/full' ? new Response('{}', { status }) : undefined)
      await contact(request('/api/find-leads/contact', { body: { id: 'scb:1001', grant }, cookie }))
      assert.match(JSON.stringify(logged.at(-1)), new RegExp(`"kind":"${kind}"`), String(status))
    }
  } finally {
    console.info = info
    console.error = error
  }
  assert.ok(!JSON.stringify(logged).includes('test-scb-nyckel'))
})

test('webbplatssteget: hård tidsgräns och fel ger ingen webbplats – SCB:s uppgifter går aldrig förlorade', async () => {
  const site = { url: 'https://foretag.example/', html: '', confidence: 'verified' as const, via: 'email' as const, evidence: 'orgnr' as const }
  assert.deepEqual(await websiteWithinBudget(async () => site, 1000), site)
  const error = console.error
  console.error = () => {}
  try {
    assert.deepEqual(await websiteWithinBudget(async () => { throw new Error('ovantat') }, 1000), { url: null, reason: 'not_reachable', failure: 'error' })
  } finally {
    console.error = error
  }
  // Ingen tid kvar i anropet: webbplatssteget startas inte alls
  let called = false
  assert.deepEqual(await websiteWithinBudget(async () => { called = true; return site }, 0), { url: null, reason: 'not_reachable', failure: 'timeout' })
  assert.equal(called, false)
  const started = Date.now()
  assert.deepEqual(await websiteWithinBudget(() => new Promise(() => {}), 50), { url: null, reason: 'not_reachable', failure: 'timeout' })
  assert.ok(Date.now() - started < 1000)

  // Rutten: egen tidsgräns (maxDuration) och webbplatssteget inom budget
  const route = readFileSync(path.join(PROJECT_ROOT, 'app/api/find-leads/contact/route.ts'), 'utf8')
  assert.match(route, /export const maxDuration = 60/)
  assert.match(route, /websiteWithinBudget\(\(\) => verifiedWebsite\(/)
})

test('nytt kontaktuppslag från leadkortet: knapp vid fel eller ej hämtat, ett anrop per klick, ingen ny sökning', () => {
  const base = { id: 'scb:1', name: 'Bageri AB', address: '', phone: '', website: '', email: null, rating: null, reviewCount: null, googleMapsUrl: '',
    source: 'SCB:s företagsregister', distanceKm: null, isBestMatch: false, matchReason: null, sourceId: 'scb' as const }
  const html = (lead: object, retry = true) => renderToStaticMarkup(createElement(LeadCard, { lead: lead as never, onRetryContact: retry ? () => {} : undefined }))
  assert.match(html({ ...base, contactStatus: 'failed' }), /<button[^>]*aria-label="Hämta kontaktuppgifter för Bageri AB"[^>]*>Försök igen<\/button>/)
  assert.match(html({ ...base, contactStatus: 'not_loaded' }), />Hämta kontaktuppgifter<\/button>/)
  for (const contactStatus of ['pending', 'loaded', 'unavailable', 'forbidden']) {
    assert.doesNotMatch(html({ ...base, contactStatus }), /Försök igen<|Hämta kontaktuppgifter</, contactStatus)
  }
  assert.doesNotMatch(html({ ...base, contactStatus: 'failed' }, false), /<button/, 'förhandsvisningen har ingen knapp')

  // Sidan: samma omgång (avbryter inte andra uppslag), egen sökning eller behörighet, aldrig en ny sökning
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  const retry = page.slice(page.indexOf('const retryContact'), page.indexOf('const handleFindLeads'))
  assert.match(retry, /contactStatus: 'pending'/)
  assert.match(retry, /loadContacts\(\[pending\], currentSearchIdRef\.current, contactGrantRef\.current, contactRun\.current\)/)
  assert.doesNotMatch(retry, /find-leads'|setCredits|setSearchHistory/)
})

test('SCB-takt utan databas: inget anrop till SCB (fail closed), tillfälligt fel som loggas som throttled', async () => {
  process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '220'
  const error = console.error
  console.error = () => {}
  await db.query('ALTER TABLE api_rate_limits RENAME TO api_rate_limits_ur_drift')
  try {
    resetFetchCalls()
    await assert.rejects(scb.scbGet('/arbetsstallen/1001/full'), (err: InstanceType<typeof scb.ScbError>) =>
      err.status === 503 && err.temporary && scb.scbErrorKind(err) === 'throttled')
    assert.ok(!fetchCalls.some(u => u.startsWith(SCB)), 'inget SCB-anrop när den gemensamma takten inte kan kontrolleras')
  } finally {
    await db.query('ALTER TABLE api_rate_limits_ur_drift RENAME TO api_rate_limits')
    console.error = error
    process.env.ZOLTRA_SCB_MIN_INTERVAL_MS = '0'
  }
})

// Arbetsställen i Falköping (kommun 1499) vars benämning är orten, en annan ort eller ett riktigt namn med orten i
const FALKOPING_NAMES = [
  [1301, '165560001301', 'FALKÖPING'], // juridiskt namn finns
  [1302, '165560001302', 'falköping'], // juridiskt namn saknas (404)
  [1303, '165560001303', 'SKÖVDE'],
  [1304, '165560001304', 'Falköpings Pizzeria'],
  [1305, '165560001305', 'Restaurang Falköping AB'],
  [1306, '165560001306', 'Falköping'], // uppslaget av juridiskt namn misslyckas (500)
] as const
const falkopingRow = ([cfarNr, peOrgNr, ben]: readonly [number, string, string]) => ({
  cfarNr, peOrgNr, ben, primarNaringsgren: { rangordning: 1, naringsgren: '56110', andelProcent: 100, avdelningsKod: 'I' },
  postAdress: { gatuAdress: 'Box 1', postNr: '52101', postOrt: 'FALKÖPING' },
  belagenhetsadress: { lan: '14', kommun: '1499', bGatuAdress: `Storgatan ${cfarNr % 100}`, bPostNr: '521 41', bPostOrt: 'FALKÖPING' },
  aeStat: '1', anstKl: '3', reklamSparrTyp: 1, telefonSparrTyp: 1, epostSparrTyp: 1,
})
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const falkopingOverride = (path: string) => {
  if (path.startsWith('/arbetsstallen/kommun/1499/count')) return jsonResponse({ count: FALKOPING_NAMES.length })
  if (path.startsWith('/arbetsstallen/kommun/1499')) return jsonResponse({ pagination: { nextCursorId: null, limit: 5000, hasMore: false }, arbetsstallen: FALKOPING_NAMES.map(falkopingRow) })
  const full = path.match(/^\/arbetsstallen\/(13\d\d)\/full$/)
  if (full) {
    const { primarNaringsgren, aeStat, anstKl, ...rest } = falkopingRow(FALKOPING_NAMES.find(r => r[0] === Number(full[1]))!)
    return jsonResponse({ ...rest, aeStat: 1, anstKl: 3, naringsgrenar: [primarNaringsgren], tel: '0515-10 00 00' })
  }
  if (path === '/juridiskaenheter/165560001301') return jsonResponse({ peOrgNr: '165560001301', namn: 'Exempelrestauranger AB (testdata)' })
  if (path === '/juridiskaenheter/165560001306') return jsonResponse({ title: 'Fel' }, 500)
  return undefined
}

test('företagsnamn: en benämning som bara är orten jämförs efter normalisering, riktiga namn behålls', () => {
  assert.equal(isPlaceOnlyName('FALKÖPING', ['Falköping']), true)
  assert.equal(isPlaceOnlyName('falköping', ['FALKÖPING']), true)
  assert.equal(isPlaceOnlyName(' Falköping ', ['Falköping kommun']), true)
  assert.equal(isPlaceOnlyName('Falköpings Pizzeria', ['Falköping']), false)
  assert.equal(isPlaceOnlyName('Restaurang Falköping AB', ['Falköping']), false)
  assert.equal(isPlaceOnlyName('SKÖVDE', ['FALKÖPING', 'Falköping']), false)
  assert.equal(isPlaceOnlyName('', ['Falköping']), false)
  assert.ok(isMissingCompanyName(MISSING_COMPANY_NAME) && isMissingCompanyName('Namn saknas i registret') && isMissingCompanyName(' '))
  assert.ok(!isMissingCompanyName('Falköpings Pizzeria'))
})

test('företagsnamn i sökningen: ortsbenämning ger juridiskt namn eller "Företagsnamn saknas", aldrig orten', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-namn@example.se')
  override = falkopingOverride
  const data = await (await findLeads(request('/api/find-leads', { body: { leadIndustry: 'restaurang', searchCity: 'Falköping', searchRadiusKm: 10 }, cookie }))).json()
  const byId = new Map((data.leads as LeadResult[]).map(l => [l.id, l]))
  const named = (cfar: number) => [byId.get(`scb:${cfar}`)?.name, byId.get(`scb:${cfar}`)?.nameSource]
  assert.deepEqual(named(1301), ['Exempelrestauranger AB (testdata)', 'legal'])
  assert.deepEqual(named(1302), [MISSING_COMPANY_NAME, 'missing'])
  assert.deepEqual(named(1303), ['SKÖVDE', 'workplace'])
  assert.deepEqual(named(1304), ['Falköpings Pizzeria', 'workplace'])
  assert.deepEqual(named(1305), ['Restaurang Falköping AB', 'workplace'])
  assert.deepEqual(named(1306), [MISSING_COMPANY_NAME, 'missing'])
  // Övriga uppgifter behålls för leads utan namn
  assert.equal(byId.get('scb:1302')?.address, 'Storgatan 2, 521 41 FALKÖPING')
  assert.equal(byId.get('scb:1302')?.orgNr, '556000-1302')
  // Juridiskt namn slås bara upp för ortsbenämningar – inte för riktiga namn
  const lookups = fetchCalls.filter(u => u.includes('/juridiskaenheter/')).map(u => u.slice(-4)).sort()
  assert.deepEqual(lookups, ['1301', '1302', '1306'])
  assert.equal(await creditsUsed('scb-namn@example.se'), 10)

  // Tidsgränsen för detaljuppslag passerad: inget uppslag, ingen ort som namn
  resetFetchCalls()
  assert.equal(await scb.workplaceName({ ben: 'FALKÖPING', peOrgNr: '165560001301' }, ['FALKÖPING'], false), null)
  assert.ok(!fetchCalls.length)
  assert.deepEqual(await scb.workplaceName({ ben: 'Falköpings Pizzeria' }, ['Falköping'], false), { name: 'Falköpings Pizzeria', nameSource: 'workplace' })
})

test('företagsnamn i kontaktuppslaget: samma namnval som i sökningen', async () => {
  override = falkopingOverride
  assert.equal((await scb.getWorkplaceContact(1301))?.name, 'Exempelrestauranger AB (testdata)')
  assert.equal((await scb.getWorkplaceContact(1302))?.name, '')
  assert.equal((await scb.getWorkplaceContact(1306))?.name, '')
  assert.equal((await scb.getWorkplaceContact(1304))?.name, 'Falköpings Pizzeria')
  assert.equal((await scb.getWorkplaceContact(1303))?.name, 'SKÖVDE')
})

test('företagsnamn: märkning i leadkortet, sparat lead och AI-mejl utan påhittat namn', () => {
  const base = { id: 'scb:1301', address: 'Agnestadsgatan 1, 521 40 Falköping', phone: '0515-10 00 00', website: '', email: null, rating: null, reviewCount: null,
    googleMapsUrl: '', source: 'SCB:s företagsregister', sourceId: 'scb' as const, distanceKm: null, isBestMatch: false, matchReason: null, industry: 'Restaurangverksamhet' }
  const text = (lead: object) => renderToStaticMarkup(createElement(LeadCard, { lead: lead as never })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  assert.match(text({ ...base, name: 'Exempelrestauranger AB', nameSource: 'legal' }), /Exempelrestauranger AB Juridiskt företagsnamn/)
  assert.ok(!/Juridiskt företagsnamn/.test(text({ ...base, name: 'Falköpings Pizzeria', nameSource: 'workplace' })))
  assert.match(text({ ...base, name: MISSING_COMPANY_NAME, nameSource: 'missing' }), /Företagsnamn saknas Agnestadsgatan 1/)

  // Sparade leads får samma namn som sökresultatet
  assert.equal(savedLeadPayload({ ...base, name: 'Exempelrestauranger AB', nameSource: 'legal' }).name, 'Exempelrestauranger AB')

  // Leadkontext och prompt: reservtexten skickas aldrig som företagsnamn
  const missing: LeadResult = { ...base, name: MISSING_COMPANY_NAME, nameSource: 'missing' }
  const context = buildLeadContext(missing)
  assert.ok(!context.includes(MISSING_COMPANY_NAME))
  assert.match(context, /^- Agnestadsgatan 1, 521 40 Falköping/)
  const prompt = buildSalesEmailPrompt({ ...EXAMPLE_DATA, prospectName: MISSING_COMPANY_NAME }, context)
  assert.ok(!prompt.includes(MISSING_COMPANY_NAME))
  assert.match(prompt, /- Company: Unknown – the company name is missing\. Never mention, guess or invent a company name/)
  // Ett riktigt namn skickas som tidigare
  const named = buildSalesEmailPrompt({ ...EXAMPLE_DATA, prospectName: 'Falköpings Pizzeria' }, buildLeadContext({ ...base, name: 'Falköpings Pizzeria' }))
  assert.match(named, /- Company: Falköpings Pizzeria\n/)
  assert.match(named, /- Falköpings Pizzeria \| Agnestadsgatan 1/)
})

// ─── SCB-uppgifter högst 30 dagar (rensning efter 28 dagar, lib/leads/scbRetention.ts) ─────────────────────

test('SCB-lagring: första lagringstiden sätts en gång; nytt sparande förlänger inte tiden', async () => {
  const leadsRoute = load<typeof LeadsRoute>('@/app/api/leads/route')
  const cookie = await createVerifiedUser(authRoute, 'scb-lagring@example.se')
  const save = () => leadsRoute.POST(request('/api/leads', { body: { name: 'Lagring AB (testdata)', email: 'info@lagring.example', placeId: 'scb:3001', source: 'scb' }, cookie }))
  assert.equal((await save()).status, 201)
  const first = (await db.query<{ scb_stored_at: Date }>(`SELECT scb_stored_at FROM lead_contacts WHERE place_id = 'scb:3001'`)).rows[0].scb_stored_at
  assert.ok(first, 'satt vid första sparandet')
  await db.query(`UPDATE lead_contacts SET created_at = created_at - interval '1 day' WHERE place_id = 'scb:3001'`)
  await save()
  const again = (await db.query<{ scb_stored_at: Date; n: number }>(`SELECT scb_stored_at, (SELECT count(*)::int FROM lead_contacts WHERE place_id = 'scb:3001') AS n FROM lead_contacts WHERE place_id = 'scb:3001'`)).rows[0]
  assert.equal(new Date(again.scb_stored_at).getTime(), new Date(first).getTime(), 'oförändrad efter nytt sparande')
  assert.equal(again.n, 1, 'ingen dubblett')
  // Google Places och manuella leads får ingen SCB-tid
  await leadsRoute.POST(request('/api/leads', { body: { name: 'Manuellt AB', email: 'm@manuellt.example' }, cookie }))
  assert.equal((await db.query(`SELECT scb_stored_at FROM lead_contacts WHERE name = 'Manuellt AB'`)).rows[0].scb_stored_at, null)
  // Den dagliga spärrkontrollen rör aldrig lagringstiden
  const recheck = readFileSync(path.join(PROJECT_ROOT, 'lib/leads/scbRecheck.ts'), 'utf8')
  assert.ok(!/scb_stored_at|UPDATE lead_contacts/.test(recheck))
})

test('SCB-lagring: rensning efter 28 dagar – gränsfall, äldre poster, kundens egna uppgifter, mejlhistorik, spärrkontroller, idempotens', async () => {
  const { purgeExpiredScbData, SCB_RETENTION_DAYS } = load<typeof import('@/lib/leads/scbRetention')>('@/lib/leads/scbRetention')
  const leadsRoute = load<typeof LeadsRoute>('@/app/api/leads/route')
  assert.equal(SCB_RETENTION_DAYS, 28)
  const cookie = await createVerifiedUser(authRoute, 'scb-rensning@example.se')
  const uid = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'scb-rensning@example.se'`)).rows[0].id
  const lead = (place: string, stored: string | null, created: string) => db.query(
    `INSERT INTO lead_contacts (user_id, name, email, company, phone, address, website, place_id, source, industry, size_class, notes, status, next_follow_up, scb_stored_at, created_at)
     VALUES ($1, 'Företag ' || $2, 'info@' || $2 || '.example', 'Företag AB', '031-100 00 00', 'Gatan 1', 'https://f.example', $2, 'scb', 'Kaféer', '1-4',
       'Egen anteckning', 'kontaktad', '2027-02-01', ${stored ? `now() - interval '${stored}'` : 'NULL'}, now() - interval '${created}')`, [uid, place])
  await lead('scb:4001', '28 days 1 minute', '28 days 1 minute') // just efter gränsen
  await lead('scb:4002', '27 days 23 hours', '40 days')          // just före gränsen (tiden räknas från scb_stored_at)
  await lead('scb:4003', null, '35 days')                         // äldre post utan tidsstämpel: created_at
  await lead('scb:4004', null, '5 days')                          // äldre post utan tidsstämpel, ny
  for (const nr of [4001, 4002, 4003, 4004, 4999]) {
    await db.query(`INSERT INTO scb_workplace_checks (cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at) VALUES ($1, 1, 1, 1, 'verified', now())
      ON CONFLICT (cfar_nr) DO NOTHING`, [nr])
  }
  const gen = (scb: boolean | null, prospect: string, age: string) => db.query(
    `INSERT INTO email_generations (user_id, form_data, result, scb_data, created_at) VALUES ($1, $2, '{}', $3, now() - interval '${age}')`,
    [uid, JSON.stringify({ prospectName: prospect, companyName: 'Mitt AB' }), scb])
  await gen(true, 'Mottagare AB', '30 days')   // SCB, gammal: raderas
  await gen(null, 'Mottagare AB', '30 days')   // äldre post med mottagare: räknas som SCB, raderas
  await gen(null, '', '30 days')               // äldre post utan mottagare: behålls
  await gen(false, 'Manuell AB', '30 days')    // inte SCB: behålls
  await gen(true, 'Ny Mottagare AB', '2 days') // SCB, ny: behålls
  const credits = async () => (await db.query(`SELECT * FROM usage_counters WHERE user_id = $1 ORDER BY period_start`, [uid])).rows

  const before = await credits()
  const result = await purgeExpiredScbData()
  assert.equal(result.ran, true)
  assert.ok(result.leads >= 2 && result.emailHistory >= 2)
  const rows = (await db.query<Record<string, unknown>>(`SELECT * FROM lead_contacts WHERE user_id = $1 ORDER BY created_at`, [uid])).rows
  const byId = (orig: string) => rows.find(r => r.place_id === orig)
  // Rensade: inga registeruppgifter eller arbetsställenummer kvar, kundens egna uppgifter finns kvar
  const purged = rows.filter(r => r.scb_purged_at)
  assert.equal(purged.length, 2)
  for (const r of purged) {
    assert.deepEqual([r.name, r.email, r.company, r.phone, r.address, r.website, r.place_id, r.industry, r.size_class, r.contact_meta], ['', '', '', '', '', '', null, null, null, null])
    assert.deepEqual([r.notes, r.status, r.next_follow_up], ['Egen anteckning', 'kontaktad', '2027-02-01'])
  }
  assert.ok(byId('scb:4002') && byId('scb:4004'), 'innanför gränsen finns kvar')
  assert.equal(byId('scb:4002')!.name, 'Företag scb:4002')
  // Mejlhistorik
  const hist = (await db.query<{ form_data: { prospectName: string }; scb_data: boolean | null }>(`SELECT form_data, scb_data FROM email_generations WHERE user_id = $1 ORDER BY created_at`, [uid])).rows
  assert.deepEqual(hist.map(h => h.form_data.prospectName).sort(), ['', 'Manuell AB', 'Ny Mottagare AB'])
  // Spärrkontroller: bara för arbetsställen i kvarvarande SCB-leads
  const checks = (await db.query<{ cfar_nr: string }>(`SELECT cfar_nr FROM scb_workplace_checks WHERE cfar_nr IN (4001, 4002, 4003, 4004, 4999) ORDER BY cfar_nr`)).rows.map(r => Number(r.cfar_nr))
  assert.deepEqual(checks, [4002, 4004])
  // API: rensade leads visas utan registeruppgifter, med status och anteckningar
  const api = (await (await leadsRoute.GET(request('/api/leads', { cookie }))).json()).leads as Record<string, unknown>[]
  const apiPurged = api.filter(l => l.scb_purged_at)
  assert.equal(apiPurged.length, 2)
  for (const l of apiPurged) assert.deepEqual([l.name, l.email, l.phone, l.place_id, l.notes], ['', '', '', null, 'Egen anteckning'])
  // Idempotent: en ny körning ändrar ingenting; krediterna påverkas aldrig
  const snapshot = (await db.query(`SELECT * FROM lead_contacts WHERE user_id = $1 ORDER BY id`, [uid])).rows
  const second = await purgeExpiredScbData()
  assert.deepEqual([second.leads, second.emailHistory, second.workplaceChecks], [0, 0, 0])
  assert.deepEqual((await db.query(`SELECT * FROM lead_contacts WHERE user_id = $1 ORDER BY id`, [uid])).rows, snapshot)
  assert.deepEqual(await credits(), before, 'krediter oförändrade')
  // Samma arbetsställe sparas på nytt efter rensningen: ny rad med ny lagringstid, den rensade raden orörd
  assert.equal((await leadsRoute.POST(request('/api/leads', { body: { name: 'Företag igen', placeId: 'scb:4001', source: 'scb' }, cookie }))).status, 201)
  const fresh = (await db.query<{ scb_stored_at: Date }>(`SELECT scb_stored_at FROM lead_contacts WHERE place_id = 'scb:4001'`)).rows
  assert.equal(fresh.length, 1)
  assert.ok(Date.now() - new Date(fresh[0].scb_stored_at).getTime() < 60_000)
})

test('SCB-lagring: generering i SCB-läget markeras som SCB-uppgifter i mejlhistoriken', async () => {
  const generate = load<typeof GenerateEmailRoute>('@/app/api/generate-email/route').POST
  const cookie = await createVerifiedUser(authRoute, 'scb-historik@example.se')
  claude.respond(() => ({ status: 200, text: JSON.stringify({
    customerAnalysis: 'Analys.', linkedinMessage: 'Hej.', followUpEmail: 'Uppföljning.',
    emails: [{ subject: 'A', body: 'Ett' }, { subject: 'B', body: 'Två' }, { subject: 'C', body: 'Tre' }],
  }) }))
  const base = { companyName: 'Test AB', companyDescription: 'Kaffe', tone: 'Professionell', length: 'Kort', language: 'Svenska', cta: 'Boka möte' }
  assert.equal((await generate(request('/api/generate-email', { body: { ...base, prospectName: 'Kafé Hamnen (testdata)' }, cookie }))).status, 200)
  // Google Places-läget (inte SCB): posten markeras inte
  process.env.ZOLTRA_LEAD_SOURCE = 'google_places'
  try {
    assert.equal((await generate(request('/api/generate-email', { body: { ...base, prospectName: 'Manuellt AB' }, cookie }))).status, 200)
  } finally {
    process.env.ZOLTRA_LEAD_SOURCE = 'scb'
  }
  const uid = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'scb-historik@example.se'`)).rows[0].id
  const flags = (await db.query<{ scb_data: boolean }>(`SELECT scb_data FROM email_generations WHERE user_id = $1 ORDER BY created_at`, [uid])).rows.map(r => r.scb_data)
  assert.deepEqual(flags, [true, false])
})

test('SCB-lagring: samtidiga körningar – den som inte får låset gör ingenting', { skip: process.env.TEST_DB !== 'postgres' && 'kräver riktig PostgreSQL (TEST_DB=postgres); PGlite har en enda session' }, async () => {
  const { purgeExpiredScbData } = load<typeof import('@/lib/leads/scbRetention')>('@/lib/leads/scbRetention')
  const { pool } = load<typeof import('@/lib/db')>('@/lib/db')
  const holder = await pool!.connect()
  try {
    await holder.query('BEGIN')
    await holder.query('SELECT pg_advisory_xact_lock(290301)')
    assert.deepEqual(await purgeExpiredScbData(), { ran: false, leads: 0, emailHistory: 0, workplaceChecks: 0 })
    await holder.query('ROLLBACK')
    assert.equal((await purgeExpiredScbData()).ran, true)
  } finally {
    holder.release()
  }
})

test('SCB-lagring: rensningen körs i båda cron-jobben; fel loggas och aviseras utan att jobbets svar ändras', async () => {
  const cron = load<typeof import('@/app/api/cron/billing-sync/route')>('@/app/api/cron/billing-sync/route').GET
  const call = () => cron(new NextRequest(`${BASE}/api/cron/billing-sync`, { headers: { authorization: 'Bearer scb-cron-hemlighet' } }))
  process.env.CRON_SECRET = 'scb-cron-hemlighet'
  const lines: string[] = []
  const orig = { info: console.info, error: console.error }
  console.info = (...a: unknown[]) => { lines.push(String(a[0])) }
  console.error = (...a: unknown[]) => { lines.push(String(a[0])) }
  try {
    const okRes = await call()
    assert.equal(okRes.status, 200)
    // Svaret visar rensningens resultat (används av reservkörningen i GitHub Actions)
    const okBody = await okRes.json()
    assert.equal(typeof okBody.scbPurge?.ran, 'boolean')
    const run = JSON.parse(lines.find(l => l.includes('"zoltra":"cron_run"'))!)
    assert.equal(run.ok, true)
    assert.equal(typeof run.scbPurge.ran, 'boolean')
    lines.length = 0
    // Rensningen misslyckas (tabellen saknas tillfälligt): jobbet svarar som vanligt men loggar fel
    await db.query('ALTER TABLE scb_workplace_checks RENAME TO scb_workplace_checks_tillfalligt')
    try {
      const failedRes = await call()
      assert.equal(failedRes.status, 200)
      assert.equal((await failedRes.json()).scbPurge, null, 'misslyckad rensning syns i svaret')
    } finally {
      await db.query('ALTER TABLE scb_workplace_checks_tillfalligt RENAME TO scb_workplace_checks')
    }
    assert.ok(lines.some(l => l.includes('"step":"scb_retention"') && l.includes('"zoltra":"cron_step"')), 'cron_step loggas')
    const failed = JSON.parse(lines.find(l => l.includes('"zoltra":"cron_run"'))!)
    assert.equal(failed.ok, false)
    // Avisering: utanför Production loggas den som skipped (inga mejl)
    assert.ok(lines.some(l => l.includes('"zoltra":"ops_alert"') && l.includes('scb_retention')))
  } finally {
    Object.assign(console, orig)
    delete process.env.CRON_SECRET
  }
  for (const f of ['app/api/cron/billing-sync/route.ts', 'app/api/cron/scb-recheck/route.ts']) {
    assert.match(readFileSync(path.join(PROJECT_ROOT, f), 'utf8'), /purgeExpiredScbData\(\)/, f)
  }
})

test('kontoexport: mejlhistorik med mottagare från SCB exporteras utan mottagaruppgifter, även i genererade texter', async () => {
  const cookie = await createVerifiedUser(authRoute, 'scb-export-historik@example.se')
  const uid = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'scb-export-historik@example.se'`)).rows[0].id
  const result = { customerAnalysis: 'Hamnkaféet Göteborg AB har sommargäster.', subjectLines: ['Till Hamnkaféet Göteborg AB'],
    emails: [{ subject: 'Hej Hamnkaféet Göteborg AB', body: 'Hej! Skriv till info@hamnkafeet.example eller se hamnkafeet.example.' }],
    linkedinMessage: 'Hej hamnkaféet göteborg ab!', followUpEmail: 'Uppföljning till Hamnkaféet Göteborg ABs ägare.' }
  const insert = (scb: boolean | null, name: string) => db.query(
    `INSERT INTO email_generations (user_id, form_data, result, selected_index, selected_subject, selected_body, scb_data)
     VALUES ($1, $2, $3, 0, 'Hej ' || $4, 'Mejl till ' || $4, $5)`,
    [uid, JSON.stringify({ companyName: 'Mitt Kafferosteri AB', productService: 'Kaffebönor', prospectName: name,
      prospectEmail: 'info@hamnkafeet.example', prospectWebsite: 'https://hamnkafeet.example/', prospectIndustry: 'Kaféer' }),
      JSON.stringify(result), name, scb])
  await insert(true, 'Hamnkaféet Göteborg AB')   // markerad SCB
  await insert(null, 'Hamnkaféet Göteborg AB')   // äldre post med mottagare: räknas som SCB
  await insert(false, 'Manuell Mottagare AB')    // inte SCB: exporteras oförändrad
  const exported = await (await load<typeof ExportRoute>('@/app/api/account/export/route').POST(
    request('/api/account/export', { body: { password: 'säkert-lösenord-123' }, cookie }))).json()
  const history = exported.emailHistory as Record<string, unknown>[]
  const scbRows = history.filter(h => h.recipient_data)
  assert.equal(scbRows.length, 2)
  const text = JSON.stringify(scbRows)
  for (const leak of ['Hamnkaféet Göteborg AB', 'hamnkaféet göteborg ab', 'info@hamnkafeet.example', 'hamnkafeet.example', 'Kaféer']) {
    assert.ok(!text.includes(leak), leak)
  }
  assert.match(text, /\[mottagare\]/)
  for (const h of scbRows) {
    const form = h.form_data as Record<string, string>
    assert.deepEqual([form.prospectName, form.prospectEmail, form.prospectWebsite, form.prospectIndustry], ['', '', '', ''])
    assert.equal(form.companyName, 'Mitt Kafferosteri AB', 'kundens egna uppgifter finns kvar')
    assert.equal(form.productService, 'Kaffebönor')
    assert.ok(!('scb_data' in h))
  }
  // Tidsstämplar och id exporteras oförändrade (inte som tomma objekt)
  for (const h of history) {
    assert.equal(typeof h.created_at, 'string')
    assert.match(String(h.created_at), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, 'ISO 8601')
    assert.match(String(h.id), /^[0-9a-f-]{36}$/)
    assert.equal(h.selected_index, 0)
  }
  const manual = history.find(h => !h.recipient_data)!
  assert.equal((manual.form_data as Record<string, string>).prospectName, 'Manuell Mottagare AB')
  assert.match(JSON.stringify(manual), /Hamnkaféet Göteborg AB/, 'poster utan SCB-mottagare är oförändrade')
})

test('uteblivna cron-körningar: försenad rensning tas igen vid ett vanligt anrop, med avisering; annars bara läsning', async () => {
  const retention = load<typeof import('@/lib/leads/scbRetention')>('@/lib/leads/scbRetention')
  const cookie = await createVerifiedUser(authRoute, 'scb-forsenad@example.se')
  const uid = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'scb-forsenad@example.se'`)).rows[0].id
  const lines: string[] = []
  const orig = { info: console.info, error: console.error }
  console.info = (...a: unknown[]) => { lines.push(String(a[0])) }
  console.error = (...a: unknown[]) => { lines.push(String(a[0])) }
  try {
    // Inget försenat (inom marginalen efter gränsen): ingen rensning
    retention.resetOverdueCheckForTests()
    await db.query(`INSERT INTO lead_contacts (user_id, name, email, place_id, source, notes, scb_stored_at) VALUES ($1, 'Inom AB', 'i@inom.example', 'scb:5001', 'scb', 'Kvar', now() - interval '28 days 12 hours')`, [uid])
    assert.equal(await retention.catchUpOverdueScbPurge(), 'ok')
    assert.equal(await retention.catchUpOverdueScbPurge(), 'throttled', 'högst var tionde minut per instans')
    assert.equal((await db.query(`SELECT name FROM lead_contacts WHERE place_id = 'scb:5001'`)).rows[0].name, 'Inom AB')
    // Mer än ett dygn försenat: rensas direkt och aviseras (utanför Production loggas aviseringen som skipped)
    await db.query(`INSERT INTO lead_contacts (user_id, name, email, place_id, source, notes, scb_stored_at) VALUES ($1, 'Försenad AB', 'f@forsenad.example', 'scb:5002', 'scb', 'Min anteckning', now() - interval '29 days 2 hours')`, [uid])
    retention.resetOverdueCheckForTests()
    assert.equal(await retention.scbPurgeOverdue(), true)
    assert.equal(await retention.catchUpOverdueScbPurge(), 'caught_up')
    const row = (await db.query<{ name: string; notes: string; scb_purged_at: Date | null }>(`SELECT name, notes, scb_purged_at FROM lead_contacts WHERE user_id = $1 AND notes = 'Min anteckning'`, [uid])).rows[0]
    assert.deepEqual([row.name, row.notes, Boolean(row.scb_purged_at)], ['', 'Min anteckning', true])
    assert.ok(lines.some(l => l.includes('"zoltra":"scb_retention_overdue"')), 'försening loggas')
    assert.ok(lines.some(l => l.includes('"zoltra":"ops_alert"') && l.includes('cron_overdue')), 'avisering')
    assert.equal(await retention.scbPurgeOverdue(), false, 'inget försenat efteråt')
  } finally {
    Object.assign(console, orig)
    retention.resetOverdueCheckForTests()
  }
  // Statusanropet startar kontrollen i bakgrunden men svarar som vanligt
  const status = readFileSync(path.join(PROJECT_ROOT, 'app/api/billing/status/route.ts'), 'utf8')
  assert.match(status, /waitUntil\(catchUpOverdueScbPurge\(\)\.then\(\(\) => undefined, \(\) => undefined\)\)/)
  void cookie
})

test('SCB-spärr för mejlförslag kontrolleras på servern: spärrat eller okänt SCB-lead ger 403 utan krediter; manipulerade klientuppgifter hjälper inte', async () => {
  const generate = load<typeof GenerateEmailRoute>('@/app/api/generate-email/route').POST
  const leadsRoute = load<typeof LeadsRoute>('@/app/api/leads/route')
  const email = 'scb-draftguard@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const other = await createVerifiedUser(authRoute, 'scb-draftguard-annan@example.se')
  const uid = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = $1`, [email])).rows[0].id
  claude.respond(() => ({ status: 200, text: JSON.stringify({
    customerAnalysis: 'Analys.', linkedinMessage: 'Hej.', followUpEmail: 'Uppföljning.',
    emails: [{ subject: 'A', body: 'Ett' }, { subject: 'B', body: 'Två' }, { subject: 'C', body: 'Tre' }],
  }) }))
  const base = { companyName: 'Test AB', companyDescription: 'Kaffe', tone: 'Professionell', length: 'Kort', language: 'Svenska', cta: 'Boka möte' }
  const check = (cfar: number, reklam: number | null, epost: number | null, ageDays = 0) => db.query(
    `INSERT INTO scb_workplace_checks (cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at)
     VALUES ($1, $2, 1, $3, 'verified', now() - ($4::int * interval '1 day'))
     ON CONFLICT (cfar_nr) DO UPDATE SET reklam_code = EXCLUDED.reklam_code, epost_code = EXCLUDED.epost_code, status = 'verified', checked_at = EXCLUDED.checked_at`,
    [cfar, reklam, epost, ageDays])
  const grant = issueContactGrant(uid, ['scb:9100001', 'scb:9100002', 'scb:9100003', 'scb:9100004', 'scb:9100005'])!
  const send = async (body: object, c = cookie) => {
    // Testet gör fler anrop än hastighetsgränsen (20 per 10 minuter) – räknarna för mejlförslag nollställs
    await db.query(`DELETE FROM api_rate_limits WHERE key LIKE 'generate-email:%'`)
    const calls = claude.prompts.length
    const res = await generate(request('/api/generate-email', { body: { ...base, ...body }, cookie: c }))
    const data = await res.json() as { reason?: string; error?: string }
    return { status: res.status, reason: data.reason, error: data.error, aiCalled: claude.prompts.length > calls }
  }
  const denied = (r: { status: number; reason?: string; aiCalled: boolean }, reason: string, msg: string) => {
    assert.equal(r.status, 403, msg); assert.equal(r.reason, reason, msg); assert.equal(r.aiCalled, false, `${msg}: inget AI-anrop`)
  }

  // Manuellt mejl till ett företag som inte finns bland kontots SCB-uppgifter: tillåtet som tidigare
  assert.equal((await send({ prospectName: 'Helt Manuellt AB' })).status, 200)
  // Andra källors id påverkas inte
  assert.equal((await send({ prospectName: 'Places AB', leadId: 'ChIJabc123' })).status, 200)
  const creditsBefore = await creditsUsed(email)

  // Okänd status: ingen kontroll gjord
  denied(await send({ prospectName: 'Okänd AB', leadId: 'scb:9100001', contactGrant: grant }), 'scb_email_unknown', 'ingen kontroll')
  // Klientens egna statusfält och källa godtas aldrig
  denied(await send({ prospectName: 'Okänd AB', leadId: 'scb:9100001', contactGrant: grant, emailStatus: 'verified', contactStatus: 'loaded', leadSource: 'google_places' }), 'scb_email_unknown', 'manipulerad status')
  // E-postspärr och reklamspärr
  await check(9100002, 1, 2)
  denied(await send({ prospectName: 'Spärr AB', leadId: 'scb:9100002', contactGrant: grant }), 'scb_email_blocked', 'e-postspärr')
  await check(9100003, 3, 1)
  denied(await send({ prospectName: 'Reklamspärr AB', leadId: 'scb:9100003', contactGrant: grant }), 'scb_email_blocked', 'reklamspärr')
  // Null och okända koder spärrar; för gammal kontroll är okänd
  await check(9100004, 1, null)
  denied(await send({ prospectName: 'Null AB', leadId: 'scb:9100004', contactGrant: grant }), 'scb_email_blocked', 'null-kod')
  await check(9100005, 1, 1, 15)
  denied(await send({ prospectName: 'Gammal AB', leadId: 'scb:9100005', contactGrant: grant }), 'scb_email_unknown', 'kontroll äldre än 14 dagar')
  // Ogiltiga id och id av fel typ
  denied(await send({ prospectName: 'X AB', leadId: 'scb:abc' }), 'scb_email_unknown', 'ogiltigt SCB-id')
  denied(await send({ prospectName: 'X AB', leadId: 9100005 }), 'scb_email_unknown', 'id av fel typ')
  assert.equal(await creditsUsed(email), creditsBefore, 'inga krediter dras vid spärr')

  // Tillåtet: färsk kontroll med kod 1 för reklam och e-post
  await check(9100006, 1, 1)
  const okGrant = issueContactGrant(uid, ['scb:9100006'])!
  assert.equal((await send({ prospectName: 'Öppet AB', leadId: 'scb:9100006', contactGrant: okGrant })).status, 200)
  // Samma arbetsställe utan behörighet (annat konto, förfalskad eller saknad behörighet): räknas som okänt
  denied(await send({ prospectName: 'Öppet AB', leadId: 'scb:9100006', contactGrant: okGrant }, other), 'scb_email_unknown', 'annat kontos behörighet')
  denied(await send({ prospectName: 'Öppet AB', leadId: 'scb:9100006', contactGrant: okGrant.slice(0, -2) + 'xx' }), 'scb_email_unknown', 'förfalskad behörighet')

  // Sparat SCB-lead med e-postspärr: stoppas med leadId, och även när klienten utelämnar id:t (namnet matchas,
  // oberoende av skiftläge och blanksteg)
  await check(9100007, 1, 2)
  assert.equal((await leadsRoute.POST(request('/api/leads', { body: { name: 'Sparad Spärr AB', placeId: 'scb:9100007', source: 'scb' }, cookie }))).status, 201)
  denied(await send({ prospectName: 'Sparad Spärr AB', leadId: 'scb:9100007' }), 'scb_email_blocked', 'sparat lead')
  denied(await send({ prospectName: '  sparad   SPÄRR ab ' }), 'scb_email_blocked', 'utelämnat id')
  // Byter klienten till ett annat, öppet id men behåller namnet stoppas det ändå
  denied(await send({ prospectName: 'Sparad Spärr AB', leadId: 'scb:9100006', contactGrant: okGrant }), 'scb_email_blocked', 'bytt id')
  // Alternativa stavningar av samma namn: osynliga tecken, hårt blanksteg, helbreddstecken, nedbrutet ä, utan ä,
  // skiljetecken och utan eller med annan bolagsform
  for (const variant of ['Sparad\u200b Spärr AB', 'Sparad\u00a0Spärr AB', 'Ｓｐａｒａｄ Ｓｐäｒｒ ＡＢ', 'Sparad Spa\u0308rr AB',
    'Sparad Sparr AB', 'Sparad-Spärr, AB.', 'Sparad Spärr', 'Sparad Spärr Aktiebolag', 'SparadSpärr AB (publ)']) {
    denied(await send({ prospectName: variant }), 'scb_email_blocked', `variant ${JSON.stringify(variant)}`)
  }
  // SCB-id i annat skiftläge eller med blanksteg räknas som SCB-id och måste vara eget och giltigt
  denied(await send({ prospectName: 'Öppet AB', leadId: ' SCB:9100006' }), 'scb_email_unknown', 'SCB-id i versaler')
  // Legitima manuella förslag med andra namn fungerar fortfarande
  assert.equal((await send({ prospectName: 'Sparad Spärrfri Konsult AB' })).status, 200, 'annat namn')
  // Ett annat konto med samma företagsnamn påverkas inte av kontots sparade lead
  assert.equal((await send({ prospectName: 'Sparad Spärr AB' }, other)).status, 200)

  // Sökhistoriken: ett resultat i en egen sökning med e-postspärr stoppar även utan id; gamla sökningar räknas inte
  await check(9100008, 1, 2)
  const search = (await db.query<{ id: string }>(
    `INSERT INTO lead_searches (user_id, source, params, results) VALUES ($1, 'scb', '{}'::jsonb, $2::jsonb) RETURNING id`,
    [uid, JSON.stringify([{ id: 'scb:9100008', name: 'Sökt Spärr AB' }])])).rows[0].id
  denied(await send({ prospectName: 'Sökt Spärr AB' }), 'scb_email_blocked', 'sökhistorik')
  denied(await send({ prospectName: 'Sökt Spärr AB', leadId: 'scb:9100008', searchId: search }), 'scb_email_blocked', 'sökhistorik med id')
  await db.query(`UPDATE lead_searches SET created_at = now() - interval '29 days' WHERE id = $1`, [search])
  assert.equal((await send({ prospectName: 'Sökt Spärr AB' })).status, 200, 'sökning utanför lagringstiden')
})
