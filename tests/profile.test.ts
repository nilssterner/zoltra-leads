import { mockFetch, resetFetchCalls } from './setup'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request, startTestDatabase, startMockClaude, load, createVerifiedUser, type TestDb } from './helpers'
import { suggestIndustries } from '@/lib/searchSuggestions'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as ProfileRoute from '@/app/api/profile/route'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as GenerateEmailRoute from '@/app/api/generate-email/route'

// Förenklade formulär: företagsprofil per konto (steg 1) och sökning med förslag från profilen (steg 2).

let db: TestDb
let claude: Awaited<ReturnType<typeof startMockClaude>>
let stopDb: () => Promise<void>
let profile: typeof ProfileRoute
let findLeads: typeof FindLeadsRoute.POST
let generate: typeof GenerateEmailRoute.POST
let anna: string
let bertil: string

const PROFILE = {
  companyName: 'Kaffekompaniet AB',
  companyDescription: 'Vi levererar kaffe och kaffemaskiner till företag',
  targetAudience: 'kaféer, kontor och restauranger',
  companyCity: 'Göteborg',
}

const textQueries: string[] = []

before(async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'test-places-key'
  claude = await startMockClaude()
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  profile = load('@/app/api/profile/route')
  findLeads = load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST
  generate = load<typeof GenerateEmailRoute>('@/app/api/generate-email/route').POST
  const authRoute = load<typeof AuthRoute>('@/app/api/auth/[...all]/route')
  anna = await createVerifiedUser(authRoute, 'profil-anna@example.se')
  bertil = await createVerifiedUser(authRoute, 'profil-bertil@example.se')

  mockFetch((url, init) => {
    if (url.startsWith('https://maps.googleapis.com/maps/api/geocode/json')) {
      return Response.json({ status: 'OK', results: [{ geometry: { location: { lat: 57.7, lng: 11.97 } } }] })
    }
    if (url === 'https://places.googleapis.com/v1/places:searchText') {
      textQueries.push(JSON.parse(String(init?.body)).textQuery)
      return Response.json({ places: [{ id: `p-${textQueries.length}`, displayName: { text: 'Kafé Test' }, location: { latitude: 57.701, longitude: 11.97 } }] })
    }
    return undefined
  })
})
after(async () => {
  await stopDb()
  await claude.stop()
})

test('branscher härleds från målgruppen utan AI', () => {
  assert.equal(suggestIndustries('kaféer, kontor och restauranger'), 'kaféer, kontor, restauranger')
  assert.equal(suggestIndustries('t.ex. bagerier; frisörer eller gym.'), 'bagerier, frisörer, gym')
  assert.equal(suggestIndustries('Kontor, kontor, a, b2, c3, d4, e5, f6'), 'Kontor, b2, c3, d4, e5')
  assert.equal(suggestIndustries(''), '')
})

test('företagsprofilen sparas per konto, kräver inloggning och validerar fälten', async () => {
  assert.equal((await profile.GET(request('/api/profile'))).status, 401)
  assert.deepEqual((await (await profile.GET(request('/api/profile', { cookie: anna }))).json()).profile, null)

  const incomplete = await profile.PUT(request('/api/profile', { method: 'PUT', body: { ...PROFILE, targetAudience: '' }, cookie: anna }))
  assert.equal(incomplete.status, 400)

  const saved = await profile.PUT(request('/api/profile', { method: 'PUT', body: { ...PROFILE, companyCity: '' }, cookie: anna }))
  assert.equal(saved.status, 200, 'orten är valfri')
  await profile.PUT(request('/api/profile', { method: 'PUT', body: PROFILE, cookie: anna }))
  assert.deepEqual((await (await profile.GET(request('/api/profile', { cookie: anna }))).json()).profile, PROFILE)
  assert.deepEqual((await (await profile.GET(request('/api/profile', { cookie: bertil }))).json()).profile, null)
})

test('steg 2 med profil från databasen: ort och branscher föreslås, precisering skickas med, korrekt filtrering', async () => {
  const loaded = (await (await profile.GET(request('/api/profile', { cookie: anna }))).json()).profile
  claude.respond(() => ({ status: 200, text: '{"ranking": [], "bestId": null}' }))
  resetFetchCalls()

  // Som formuläret skickar det: sökort = företagets ort, branscher = förslag från målgruppen
  const res = await findLeads(request('/api/find-leads', {
    body: {
      ...loaded,
      searchCity: loaded.companyCity,
      leadIndustry: suggestIndustries(loaded.targetAudience),
      leadCriteria: 'med lunchservering',
      searchRadiusKm: 25,
    },
    cookie: anna,
  }))
  assert.equal(res.status, 200)
  assert.deepEqual(textQueries.sort(), ['kaféer företag', 'kontor företag', 'restauranger företag'])
  assert.match(claude.prompts.at(-1)!, /Specifik kundbeskrivning \(viktigast att matcha mot\): med lunchservering/)
  assert.match(claude.prompts.at(-1)!, /Målgrupp: kaféer, kontor och restauranger/)
  assert.ok(!/Produkt\/tjänst/.test(claude.prompts.at(-1)!))
  assert.equal((await res.json()).quota.creditsUsed, 10)
})

test('tomt branschfält: servern härleder branscherna från målgruppen; utan båda nekas sökningen utan kostnad', async () => {
  textQueries.length = 0
  const loaded = (await (await profile.GET(request('/api/profile', { cookie: anna }))).json()).profile
  const res = await findLeads(request('/api/find-leads', { body: { ...loaded, searchCity: 'Borås', leadIndustry: '' }, cookie: anna }))
  assert.equal(res.status, 200)
  assert.equal(textQueries.length, 3)

  const none = await findLeads(request('/api/find-leads', { body: { searchCity: 'Borås' }, cookie: bertil }))
  assert.equal(none.status, 400)
  assert.equal((await none.json()).error, 'Ange vilka kunder du vill nå eller vilka branscher du vill söka efter.')
  const { rows } = await db.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = 'profil-bertil@example.se'`
  )
  assert.equal(rows[0].n, 0)
})

test('steg 3: mejlgenerering fungerar med profilen från databasen, utan fältet produkt/tjänst', async () => {
  const loaded = (await (await profile.GET(request('/api/profile', { cookie: anna }))).json()).profile
  claude.respond(() => ({ status: 200, text: JSON.stringify({
    customerAnalysis: 'Ett kafé.', linkedinMessage: 'Hej', followUpEmail: 'Uppföljning',
    emails: [{ subject: 'A', body: 'Ett' }, { subject: 'B', body: 'Två' }, { subject: 'C', body: 'Tre' }],
  }) }))
  const res = await generate(request('/api/generate-email', {
    body: { ...loaded, prospectName: 'Kafé Test', prospectIndustry: 'Kafé', tone: 'Professionell', length: 'Kort', language: 'Svenska', cta: 'Boka möte' },
    cookie: anna,
  }))
  assert.equal(res.status, 200)
  const prompt = claude.prompts.at(-1)!
  assert.match(prompt, /What they do: Vi levererar kaffe och kaffemaskiner till företag/)
  assert.ok(!prompt.includes('Product/Service'))
})

test('saknas profiltabellen nekas anropet säkert (503)', async () => {
  await db.exec('ALTER TABLE company_profiles RENAME TO company_profiles_tillfalligt')
  try {
    assert.equal((await profile.GET(request('/api/profile', { cookie: anna }))).status, 503)
  } finally {
    await db.exec('ALTER TABLE company_profiles_tillfalligt RENAME TO company_profiles')
  }
})
