import { fetchCalls, mockFetch, resetFetchCalls } from './setup'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { request, startTestDatabase, startMockClaude, load, createVerifiedUser, type TestDb } from './helpers'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import { createStatusSaver, type SaveState } from '@/lib/pipelineStatus'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as GenerateEmailRoute from '@/app/api/generate-email/route'

// Kärnflödet med krediter och mockade Google Places- och Claude-svar. Inga riktiga API-anrop.

let db: TestDb
let claude: Awaited<ReturnType<typeof startMockClaude>>
let stopDb: () => Promise<void>
let findLeads: typeof FindLeadsRoute.POST
let generateEmail: typeof GenerateEmailRoute.POST
let session: string
let authRoute: typeof AuthRoute

before(async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'test-places-key'
  claude = await startMockClaude()
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  findLeads = load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST
  generateEmail = load<typeof GenerateEmailRoute>('@/app/api/generate-email/route').POST
  authRoute = load<typeof AuthRoute>('@/app/api/auth/[...all]/route')
  session = await createVerifiedUser(authRoute, 'karna@example.se')
})
after(async () => {
  await stopDb()
  await claude.stop()
})
// Varje test börjar med oanvända Free-krediter (30 krediter, 2 sökningar)
beforeEach(async () => {
  resetFetchCalls()
  claude.prompts.length = 0
  await db.query(`DELETE FROM usage_counters WHERE user_id = (SELECT id FROM users WHERE email = 'karna@example.se')`)
})

async function usage() {
  const { rows } = await db.query<{ credits_used: number; leads_used: number; generations_used: number }>(
    `SELECT u.credits_used, u.leads_used, u.generations_used FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = 'karna@example.se'`
  )
  return rows[0] ?? { credits_used: 0, leads_used: 0, generations_used: 0 }
}

async function setUsage(credits: number, leads: number) {
  await db.query(
    `INSERT INTO usage_counters (user_id, period_start, credits_used, leads_used)
     SELECT id, to_timestamp(0), $1, $2 FROM users WHERE email = 'karna@example.se'
     ON CONFLICT (user_id, period_start) DO UPDATE SET credits_used = $1, leads_used = $2`,
    [credits, leads]
  )
}

const quotaWith = (creditsUsed: number, leadSearchesUsed: number) =>
  ({ planId: 'free', creditsUsed, creditsLimit: 30, leadSearchesUsed, leadSearchesLimit: 2 })

// ─── Mockade Google-svar ───────────────────────────────────────────────────

const GOTEBORG = { lat: 57.7089, lng: 11.9746 }
const place = (id: string, name: string, lat: number, lng: number, extra: Record<string, unknown> = {}) => ({
  id, displayName: { text: name }, formattedAddress: `${name}, Göteborg`, location: { latitude: lat, longitude: lng },
  googleMapsUri: `https://maps.example/${id}`, ...extra,
})
const BISTRO = place('p1', 'Bistro Ett', 57.705, 11.97, { websiteUri: 'https://bistro.example/', rating: 4.5, userRatingCount: 200 })
const CAFE = place('p2', 'Café Två', 57.72, 11.95, { rating: 4.0, userRatingCount: 10, websiteUri: 'https://cafe.example/' })
const STOCKHOLM = place('p3', 'Långt Bort AB', 59.33, 18.06)

const placesRequests: { textQuery: string; apiKey: string; pageSize: number }[] = []
const websiteRequests: string[] = []

function googleMocks(options: { placesStatus?: number; geocodeFound?: boolean; empty?: boolean; many?: boolean } = {}) {
  placesRequests.length = 0
  websiteRequests.length = 0
  mockFetch((url, init) => {
    if (url.startsWith('https://maps.googleapis.com/maps/api/geocode/json')) {
      const results = options.geocodeFound === false ? [] : [{ geometry: { location: GOTEBORG } }]
      return Response.json({ status: results.length ? 'OK' : 'ZERO_RESULTS', results })
    }
    if (url === 'https://places.googleapis.com/v1/places:searchText') {
      const body = JSON.parse(String(init?.body))
      placesRequests.push({ textQuery: body.textQuery, pageSize: body.pageSize, apiKey: (init?.headers as Record<string, string>)['X-Goog-Api-Key'] })
      if (options.placesStatus) return new Response('fel', { status: options.placesStatus })
      if (options.empty) return Response.json({})
      if (options.many) {
        const term = placesRequests.length
        return Response.json({ places: Array.from({ length: 20 }, (_, i) =>
          place(`t${term}-${i}`, `Företag ${term}-${i}`, 57.70 + i * 0.001, 11.97, { websiteUri: `https://f${term}-${i}.example/` })) })
      }
      const places = body.textQuery === 'restaurang företag' ? [BISTRO, STOCKHOLM] : [CAFE, BISTRO]
      return Response.json({ places })
    }
    if (url.endsWith('.example/')) {
      websiteRequests.push(url)
      if (url === 'https://bistro.example/') return new Response('<a href="mailto:info@bistro.example">Kontakt</a>')
      // Adress på annan domän i löptext (t.ex. webbyrån) ska inte användas
      if (url === 'https://cafe.example/') return new Response('<p>Sidan gjord av info@webbyra.example</p>')
      return new Response('<p>Ingen kontaktadress</p>')
    }
    return undefined
  })
}

const SEARCH = {
  leadIndustry: 'restaurang, café', searchCity: 'Göteborg', searchRadiusKm: 25,
  companyName: 'Testbolaget AB', companyDescription: 'Vi levererar kaffe', productService: 'Kaffe', targetAudience: 'Kaféer',
}
const RANKING = '{"ranking": [{"id": "p2", "reason": "Kafé nära centrum"}, {"id": "p1", "reason": "Populär restaurang"}], "bestId": "p2"}'

// ─── Leadsökning ───────────────────────────────────────────────────────────

test('leadsökning: söker per bransch, slår ihop dubbletter, filtrerar avstånd, rankar med AI och drar 10 krediter', async () => {
  googleMocks()
  claude.respond(() => ({ status: 200, text: RANKING }))

  const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie: session }))
  assert.equal(res.status, 200)
  const data = await res.json()

  assert.deepEqual(placesRequests.map(r => r.textQuery).sort(), ['café företag', 'restaurang företag'])
  assert.ok(placesRequests.every(r => r.apiKey === 'test-places-key' && r.pageSize === 20))
  assert.deepEqual(data.leads.map((l: { name: string }) => l.name), ['Café Två', 'Bistro Ett'])
  assert.equal(data.leads[0].isBestMatch, true)
  assert.equal(data.leads[0].matchReason, 'Kafé nära centrum')
  assert.ok(data.leads.every((l: { distanceKm: number }) => l.distanceKm < 25))
  assert.equal(data.message, 'Hittade 2 företag inom 25 km')
  assert.match(claude.prompts[0], /Välj ut och rangordna de högst 20 kandidater/)

  assert.deepEqual(data.quota, quotaWith(10, 1))
  assert.equal((await usage()).credits_used, 10)
})

test('leadsökning: endast e-post som står på webbplatsen – adresser på annan domän i löptext används inte', async () => {
  googleMocks()
  claude.respond(() => ({ status: 200, text: RANKING }))
  const data = await (await findLeads(request('/api/find-leads', { body: SEARCH, cookie: session }))).json()
  const byName = Object.fromEntries(data.leads.map((l: { name: string; email: string | null }) => [l.name, l.email]))
  assert.equal(byName['Bistro Ett'], 'info@bistro.example')
  assert.equal(byName['Café Två'], null)
})

test('leadsökning: högst 5 Places-anrop, upp till 20 företag och e-post hämtas bara för dem', async () => {
  googleMocks({ many: true })
  claude.respond(() => ({ status: 200, text: '{"ranking": [], "bestId": null}' }))
  const res = await findLeads(request('/api/find-leads', {
    body: { ...SEARCH, leadIndustry: 'a, b, c, d, e, f, g' }, cookie: session,
  }))
  const data = await res.json()
  assert.equal(placesRequests.length, 5)
  assert.equal(data.leads.length, 20)
  assert.equal(websiteRequests.length, 20)
  // AI-rankningen får högst 40 kandidater
  assert.equal((claude.prompts[0].match(/^id: /gm) ?? []).length, 40)
  assert.equal((await usage()).credits_used, 10)
})

test('leadsökning: ogiltigt AI-svar ger reservsortering och sökningen räknas', async () => {
  googleMocks()
  claude.respond(() => ({ status: 200, text: 'inte json' }))
  const data = await (await findLeads(request('/api/find-leads', { body: SEARCH, cookie: session }))).json()
  assert.deepEqual(data.leads.map((l: { name: string }) => l.name), ['Bistro Ett', 'Café Två'])
  assert.equal(data.leads[0].matchReason, null)
  assert.equal((await usage()).credits_used, 10)
})

test('leadsökning: tekniskt fel hos Google Places ger 502 och krediterna återförs', async () => {
  googleMocks({ placesStatus: 500 })
  const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie: session }))
  assert.equal(res.status, 502)
  const u = await usage()
  assert.equal(u.credits_used, 0)
  assert.equal(u.leads_used, 0)
  assert.equal(claude.prompts.length, 0)
})

test('leadsökning: okänd stad kostar inget och gör inga Places-anrop; genomförd sökning utan träffar räknas', async () => {
  googleMocks({ geocodeFound: false })
  const unknown = await findLeads(request('/api/find-leads', { body: SEARCH, cookie: session }))
  assert.equal(unknown.status, 400)
  assert.match((await unknown.json()).error, /Kunde inte hitta staden "Göteborg"/)
  assert.equal(placesRequests.length, 0)
  assert.equal((await usage()).credits_used, 0)

  googleMocks({ empty: true })
  const empty = await findLeads(request('/api/find-leads', { body: SEARCH, cookie: session }))
  assert.equal(empty.status, 200)
  const data = await empty.json()
  assert.deepEqual(data.leads, [])
  assert.deepEqual(data.quota, quotaWith(10, 1))
  // Google Places behåller sin kreditmodell: även 0 resultat debiteras (återföringen gäller bara SCB)
  assert.equal((await usage()).credits_used, 10)
})

test('leadsökning: ogiltig indata nekas innan krediter eller externa anrop', async () => {
  const res = await findLeads(request('/api/find-leads', { body: { searchCity: 'Göteborg' }, cookie: session }))
  assert.equal(res.status, 400)
  assert.equal((await res.json()).error, 'Ange vilka kunder du vill nå eller vilka branscher du vill söka efter.')
  assert.equal(fetchCalls.length, 0)
  assert.equal((await usage()).credits_used, 0)
})

test('leadsökning: sökgränsen nås – nekas innan Google eller Claude anropas', async () => {
  await setUsage(20, 2)
  googleMocks()
  const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie: session }))
  assert.equal(res.status, 402)
  assert.equal((await res.json()).error,
    'Du har gjort alla 2 leadsökningar som ingår i Free. Du kan fortfarande skapa mejlförslag om du har krediter kvar.')
  assert.equal(fetchCalls.length, 0)
  assert.equal(claude.prompts.length, 0)
})

test('leadsökning: för få krediter – nekas innan Google anropas', async () => {
  await setUsage(25, 1)
  googleMocks()
  const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie: session }))
  assert.equal(res.status, 402)
  assert.equal((await res.json()).error,
    'Det här kostar 10 krediter, men du har bara 5 krediter kvar. Du kan fortfarande skapa mejlförslag (1 kredit).')
  assert.equal(fetchCalls.length, 0)
})

// ─── Mejlgenerering ────────────────────────────────────────────────────────

const EMAIL_BODY = {
  companyName: 'Testbolaget AB', companyDescription: 'Vi levererar kaffe', productService: 'Kaffe',
  targetAudience: 'Kaféer', companyCity: 'Göteborg', prospectName: 'Café Två', prospectEmail: '',
  prospectWebsite: '', prospectIndustry: 'Café', prospectProblem: '',
  tone: 'Professionell', length: 'Kort', language: 'Svenska', cta: 'Boka möte',
  leadContext: '- Café Två | Göteborg',
}

const VALID_RESULT = {
  customerAnalysis: 'Ett kafé i centrala Göteborg.',
  emails: [
    { subject: 'Kaffe till Café Två', body: 'Hej!' },
    { subject: 'Bättre bönor', body: 'Hej igen!' },
    { subject: 'Snabb leverans', body: 'Hej på er!' },
  ],
  linkedinMessage: 'Hej, vi levererar kaffe.',
  followUpEmail: 'Hej, följer upp mitt mejl.',
}

test('mejlgenerering: tre förslag i ett anrop kostar 1 kredit', async () => {
  claude.respond(() => ({ status: 200, text: JSON.stringify(VALID_RESULT) }))
  const res = await generateEmail(request('/api/generate-email', { body: EMAIL_BODY, cookie: session }))
  assert.equal(res.status, 200)
  const data = await res.json()
  assert.deepEqual(data.subjectLines, ['Kaffe till Café Två', 'Bättre bönor', 'Snabb leverans'])
  assert.deepEqual(data.quota, quotaWith(1, 0))
  assert.equal(claude.prompts.length, 1)
  assert.match(claude.prompts[0], /Skriv ALLT på svenska/)
  assert.equal(fetchCalls.length, 0)
})

test('mejlgenerering: fel struktur eller API-fel återför krediten', async () => {
  claude.respond(() => ({ status: 200, text: JSON.stringify({ customerAnalysis: 'x', emails: [] }) }))
  const bad = await generateEmail(request('/api/generate-email', { body: EMAIL_BODY, cookie: session }))
  assert.equal(bad.status, 500)
  assert.equal((await bad.json()).error, 'Kunde inte tolka AI-svaret. Försök igen.')

  claude.respond(() => ({ status: 400 }))
  assert.equal((await generateEmail(request('/api/generate-email', { body: EMAIL_BODY, cookie: session }))).status, 500)
  assert.equal((await usage()).credits_used, 0)
})

test('mejlgenerering: saknade fält nekas utan kreditavdrag', async () => {
  const res = await generateEmail(request('/api/generate-email', { body: { ...EMAIL_BODY, companyName: '' }, cookie: session }))
  assert.equal(res.status, 400)
  assert.equal(claude.prompts.length, 0)
  assert.equal((await usage()).credits_used, 0)
})

test('mejlgenerering: slut på krediter nekas innan Claude anropas', async () => {
  await setUsage(30, 2)
  const res = await generateEmail(request('/api/generate-email', { body: EMAIL_BODY, cookie: session }))
  assert.equal(res.status, 402)
  assert.equal((await res.json()).error, 'Dina krediter är slut. Free-planens krediter är engångskrediter och fylls inte på.')
  assert.equal(claude.prompts.length, 0)
})

// ─── Databasen otillgänglig ────────────────────────────────────────────────

test('kostsamma anrop nekas säkert (503) om kreditdatabasen inte kan nås', async () => {
  // Eget konto: huvudkontot har redan nått gränsen för antal sökningar per 10 minuter
  const session = await createVerifiedUser(authRoute, 'dbfel@example.se')
  await db.exec('ALTER TABLE usage_counters RENAME TO usage_counters_tillfalligt')
  try {
    googleMocks()
    claude.respond(() => ({ status: 200, text: JSON.stringify(VALID_RESULT) }))
    const leads = await findLeads(request('/api/find-leads', { body: SEARCH, cookie: session }))
    const mail = await generateEmail(request('/api/generate-email', { body: EMAIL_BODY, cookie: session }))
    assert.equal(leads.status, 503)
    assert.equal(mail.status, 503)
    assert.equal((await mail.json()).error, 'Tjänsten är tillfälligt otillgänglig. Försök igen om en stund.')
    assert.equal(fetchCalls.length, 0)
    assert.equal(claude.prompts.length, 0)
  } finally {
    await db.exec('ALTER TABLE usage_counters_tillfalligt RENAME TO usage_counters')
  }
})

// ─── Samtidiga anrop via API:t ─────────────────────────────────────────────

test('samtidiga leadsökningar via API:t ger aldrig fler än 2 sökningar på Free', async () => {
  const cookie = await createVerifiedUser(authRoute, 'parallell@example.se')
  googleMocks()
  claude.respond(() => ({ status: 200, text: '{"ranking": [], "bestId": null}' }))

  const responses = await Promise.all(
    Array.from({ length: 8 }, () => findLeads(request('/api/find-leads', { body: SEARCH, cookie })))
  )
  // Låset släpper bara igenom en sökning åt gången (överlappande anrop får 409 utan kostnad)
  const statuses = responses.map(r => r.status)
  assert.ok(statuses.every(s => [200, 402, 409].includes(s)), `statusar: ${statuses.join(',')}`)
  assert.ok(statuses.includes(409), `statusar: ${statuses.join(',')}`)
  const ok = statuses.filter(s => s === 200).length
  assert.ok(ok >= 1 && ok <= 2, `statusar: ${statuses.join(',')}`)

  // Fyll upp till gränsen i följd; därefter nekas med 402
  if (ok === 1) assert.equal((await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))).status, 200)
  assert.equal((await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))).status, 402)
  assert.equal(placesRequests.length, 2 * 2, 'Places anropas bara för godkända sökningar')

  const { rows } = await db.query<{ credits_used: number; leads_used: number }>(
    `SELECT u.credits_used, u.leads_used FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = 'parallell@example.se'`
  )
  assert.deepEqual({ ...rows[0] }, { credits_used: 20, leads_used: 2 })
})

// ─── Kostnadslogg ──────────────────────────────────────────────────────────

test('kostnadsloggen: alla anrop per sökning och mejlgenerering, kostnad per konto och månad, utan personuppgifter', async () => {
  const cookie = await createVerifiedUser(authRoute, 'kostnad@example.se')
  const uid = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'kostnad@example.se'`)).rows[0].id
  await db.query('DELETE FROM api_cost_log')
  googleMocks()
  claude.respond(prompt => ({ status: 200, text: prompt.includes('KANDIDATER') ? RANKING : JSON.stringify(VALID_RESULT) }))

  assert.equal((await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))).status, 200)
  const rankingPrompt = claude.prompts[claude.prompts.length - 1]
  assert.match(rankingPrompt, /högst 20 kandidater/)
  assert.match(rankingPrompt, /hitta inte på något om företaget/)
  assert.equal((await generateEmail(request('/api/generate-email', { body: EMAIL_BODY, cookie }))).status, 200)
  // Ett misslyckat AI-anrop loggas också (krediten återförs som tidigare)
  claude.respond(() => ({ status: 500 }))
  const failed = await generateEmail(request('/api/generate-email', { body: EMAIL_BODY, cookie }))
  assert.equal(failed.status, 503)
  assert.match((await failed.json()).error, /AI-tjänsten är tillfälligt överbelastad/)

  const { rows } = await db.query<{ operation: string; item: string; calls: number; input_tokens: number | null; estimated_usd: string; mode: string; request_id: string; failed: boolean }>(
    'SELECT operation, item, calls, input_tokens, estimated_usd, mode, request_id, failed FROM api_cost_log ORDER BY id'
  )
  assert.deepEqual(rows.map(r => [r.operation, r.item, r.calls, r.failed]), [
    ['leadSearch', 'google:geocoding', 1, false],
    ['leadSearch', 'google:places-text-search', 2, false],
    ['leadSearch', 'anthropic:claude-sonnet-4-6', 1, false],
    ['leadSearch', 'web:email-lookup', 2, false],
    ['emailGeneration', 'anthropic:claude-sonnet-4-6', 1, false],
    ['emailGeneration', 'anthropic:claude-sonnet-4-6', 1, true],
  ])
  // Testkörningar märks som test, aldrig som produktion; en sökning har ett gemensamt id
  assert.ok(rows.every(r => r.mode === 'test'))
  assert.equal(new Set(rows.slice(0, 4).map(r => r.request_id)).size, 1)
  assert.notEqual(rows[4].request_id, rows[0].request_id)
  // Listpriser: geokodning 0,005, Places 2 × 0,035, webbplatser 0, AI efter tokens
  assert.deepEqual(rows.slice(0, 2).map(r => Number(r.estimated_usd)), [0.005, 0.07])
  assert.equal(Number(rows[3].estimated_usd), 0)
  assert.ok(Number(rows[2].estimated_usd) > 0 && Number(rows[4].estimated_usd) > 0)

  // Per konto och månad: 1 sökning och 2 genereringar
  const perUser = (await db.query<{ operation: string; requests: number; external_calls: number; estimated_usd: string }>(
    'SELECT operation, requests, external_calls, estimated_usd FROM user_api_costs WHERE user_id = $1 ORDER BY operation', [uid]
  )).rows
  assert.deepEqual(perUser.map(r => [r.operation, r.requests, r.external_calls]), [['emailGeneration', 2, 2], ['leadSearch', 1, 6]])
  const searchUsd = rows.slice(0, 4).reduce((sum, r) => sum + Number(r.estimated_usd), 0)
  assert.ok(Math.abs(Number(perUser[1].estimated_usd) - searchUsd) < 1e-6)

  const columns = (await db.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_name = 'api_cost_log'`
  )).rows.map(r => r.column_name)
  assert.ok(!columns.some(c => /user|email|name|query|key/.test(c)), 'inga personuppgifter eller nycklar i loggen')
})

test('pipelinestatus: sparar automatiskt, visar sparstatus, återställer vid fel och låter senaste valet vinna', async () => {
  // Styrbara serversvar: varje anrop väntar tills testet avgör det
  const calls: { status: string; settle: (ok: boolean) => void }[] = []
  const db = new Map<string, string>()
  const put = (id: string, status: string) => new Promise<{ status: string } | null>(resolve => {
    calls.push({ status, settle: ok => { if (ok) db.set(id, status); resolve(ok ? { status } : null) } })
  })
  const states: SaveState[] = []
  const restored: string[] = []
  const saver = createStatusSaver<string, { status: string }>(put, {
    onState: (_id, s) => states.push(s),
    onRestore: (_id, s) => restored.push(s),
  })
  const tick = () => new Promise(resolve => setImmediate(resolve))
  saver.init('a', 'ny')

  // Lyckat sparande: Sparar… och sedan Ändring sparad
  const first = saver.change('a', 'kontaktad')
  assert.deepEqual(states, ['saving'])
  calls[0].settle(true)
  await first
  assert.deepEqual(states, ['saving', 'saved'])
  assert.equal(db.get('a'), 'kontaktad')

  // Misslyckat sparande: felmeddelande och senast sparade status visas igen; nytt försök går att göra
  states.length = 0
  const failed = saver.change('a', 'svarat')
  calls[1].settle(false)
  await failed
  assert.deepEqual(states, ['saving', 'error'])
  assert.deepEqual(restored, ['kontaktad'])
  const retry = saver.change('a', 'svarat')
  calls[2].settle(true)
  await retry
  assert.equal(db.get('a'), 'svarat')

  // Snabba ändringar: bara ett anrop åt gången, mellanvalen hoppas över och det senaste sparas sist
  states.length = 0
  const rapid = saver.change('a', 'möte_bokat')
  void saver.change('a', 'avböjt')
  void saver.change('a', 'ny')
  assert.equal(calls.length, 4, 'inget parallellt anrop medan ett pågår')
  calls[3].settle(true)
  await tick()
  assert.equal(calls.length, 5)
  assert.equal(calls[4].status, 'ny', 'det senaste valet skickas')
  calls[4].settle(true)
  await rapid
  assert.equal(db.get('a'), 'ny')
  assert.equal(states.at(-1), 'saved')
  assert.ok(!states.includes('error'))

  // Fel på ett äldre anrop när ett nyare val finns: det nyare sparas, ingen återställning
  restored.length = 0
  const older = saver.change('a', 'kontaktad')
  void saver.change('a', 'svarat')
  calls[5].settle(false)
  await tick()
  calls[6].settle(true)
  await older
  assert.equal(db.get('a'), 'svarat')
  assert.deepEqual(restored, [])
})
