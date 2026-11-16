import { mockFetch, resetFetchCalls } from './setup'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { request, startTestDatabase, load, createVerifiedUser, PROJECT_ROOT, type TestDb } from './helpers'
import { mockScbResponse } from '@/lib/mock/scb'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as Scb from '@/lib/leads/scb'

// SCB-sökning med 0 resultat: krediter och leadsökning återförs exakt en gång, saldot i svaret stämmer,
// ingen sökhistorik eller kontaktbehörighet. 1–20 resultat debiteras som tidigare. Mockade SCB-svar.

const SCB = 'https://apiafr.scb.se/v1'
let db: TestDb
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let findLeads: typeof FindLeadsRoute.POST
let scb: typeof Scb
let rows: Record<string, unknown>[] = []
// Körs när kommunlistan hämtas, alltså efter att krediterna reserverats
let duringScan: (() => Promise<void>) | null = null

before(async () => {
  const started = await startTestDatabase()
  db = started.db
  stopDb = started.stop
  Object.assign(process.env, { SCB_API_KEY: 'test-scb-nyckel', ZOLTRA_SCB_MIN_INTERVAL_MS: '0', ZOLTRA_LEAD_SOURCE: 'scb', ZOLTRA_SEARCH_HISTORY_UNVERIFIED: '1' })
  authRoute = load('@/app/api/auth/[...all]/route')
  findLeads = load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST
  scb = load('@/lib/leads/scb')
})
after(async () => {
  for (const key of ['SCB_API_KEY', 'ZOLTRA_SCB_MIN_INTERVAL_MS', 'ZOLTRA_LEAD_SOURCE', 'ZOLTRA_SEARCH_HISTORY_UNVERIFIED']) delete process.env[key]
  mockFetch(null)
  await stopDb()
})
beforeEach(() => {
  resetFetchCalls()
  rows = []
  duringScan = null
  scb.clearScbCache()
  mockFetch(async url => {
    if (!url.startsWith(SCB)) return undefined
    const p = url.slice(SCB.length)
    const [pathname] = p.split('?')
    if (pathname === '/arbetsstallen/kommun/1480/count') return Response.json({ count: 10 })
    if (pathname === '/arbetsstallen/kommun/1480') {
      if (duringScan) await duringScan()
      return Response.json({ pagination: { nextCursorId: null, limit: 5000, hasMore: false }, arbetsstallen: rows })
    }
    return mockScbResponse(p)
  })
})

const ae = (cfarNr: number) => ({
  cfarNr, peOrgNr: `16556${String(cfarNr).padStart(7, '0')}`, ben: `Krog ${cfarNr}`,
  primarNaringsgren: { rangordning: 1, naringsgren: '56110', andelProcent: 100 },
  belagenhetsadress: { lan: '14', kommun: '1480', bGatuAdress: `Gatan ${cfarNr}`, bPostNr: '411 01', bPostOrt: 'Göteborg' },
  aeStat: '1', anstKl: '3', reklamSparrTyp: 0, telefonSparrTyp: 0, epostSparrTyp: 0,
})
const withRows = (n: number) => { rows = Array.from({ length: n }, (_, i) => ae(4000 + i)) }
type Quota = { creditsUsed: number; leadSearchesUsed: number }
type Result = { leads: unknown[]; message: string; quota?: Quota; refunded?: boolean; searchId: string | null; contactGrant: string | null; error?: string }
const search = async (cookie: string, extra: Record<string, unknown> = {}) => {
  const res = await findLeads(request('/api/find-leads', { body: { leadIndustry: 'restaurangverksamhet', searchCity: 'Göteborg', searchRadiusKm: 10, ...extra }, cookie }))
  return { status: res.status, data: await res.json() as Result }
}
const usage = async (email: string) => {
  const { rows: r } = await db.query<{ c: number; l: number }>(
    `SELECT COALESCE(SUM(credits_used), 0)::int AS c, COALESCE(SUM(leads_used), 0)::int AS l FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = $1`, [email])
  return { credits: r[0].c, searches: r[0].l }
}
const savedSearches = async (email: string) => Number((await db.query<{ n: number }>(
  'SELECT COUNT(*)::int AS n FROM lead_searches s JOIN users ON users.id = s.user_id WHERE users.email = $1', [email])).rows[0].n)

test('0 resultat återförs med rätt saldo; 1 och 20 resultat debiteras som tidigare; Free-planens gränser gäller levererade sökningar', async () => {
  const email = 'kredit-noll@example.se'
  const cookie = await createVerifiedUser(authRoute, email)

  // 0 resultat två gånger: inget förbrukas (Free har bara 2 sökningar)
  for (let i = 0; i < 2; i++) {
    const empty = await search(cookie)
    assert.equal(empty.status, 200)
    assert.deepEqual(empty.data.leads, [])
    assert.equal(empty.data.refunded, true)
    assert.deepEqual([empty.data.quota?.creditsUsed, empty.data.quota?.leadSearchesUsed], [0, 0], 'saldot i svaret efter återföringen')
    assert.match(empty.data.message, /^Inga arbetsställen hittades i Göteborg kommun för vald bransch\. Inga krediter eller leadsökningar har förbrukats\.$/)
    assert.equal(empty.data.searchId, null)
    assert.equal(empty.data.contactGrant, null, 'ingen behörighet för kontaktuppslag')
  }
  assert.deepEqual(await usage(email), { credits: 0, searches: 0 })
  assert.equal(await savedSearches(email), 0, 'tomma sökningar sparas inte i historiken')

  // 1 resultat och 20 resultat (av 25): 10 krediter och 1 sökning vardera
  withRows(1)
  const one = await search(cookie)
  assert.equal(one.data.leads.length, 1)
  assert.deepEqual([one.data.quota?.creditsUsed, one.data.quota?.leadSearchesUsed], [10, 1])
  assert.ok(one.data.searchId && one.data.contactGrant, 'sökning med resultat sparas och får behörighet')
  withRows(25)
  const twenty = await search(cookie)
  assert.equal(twenty.data.leads.length, 20)
  assert.deepEqual([twenty.data.quota?.creditsUsed, twenty.data.quota?.leadSearchesUsed], [20, 2])
  assert.doesNotMatch(twenty.data.message, /Inga krediter/)
  assert.deepEqual(await usage(email), { credits: 20, searches: 2 })
  assert.equal(await savedSearches(email), 2)

  // Free-planens två sökningar är förbrukade: nästa nekas innan något reserveras eller hämtas från SCB
  rows = []
  const denied = await search(cookie)
  assert.equal(denied.status, 402)
  assert.match(denied.data.error!, /alla 2 leadsökningar/)
  assert.deepEqual(await usage(email), { credits: 20, searches: 2 })
})

test('exakt en återföring: tidigare förbrukning påverkas aldrig, och ingen andra återföring efteråt', async () => {
  const email = 'kredit-en-gang@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  withRows(1)
  await search(cookie)
  assert.deepEqual(await usage(email), { credits: 10, searches: 1 })
  rows = []
  const empty = await search(cookie)
  assert.equal(empty.data.refunded, true)
  assert.deepEqual([empty.data.quota?.creditsUsed, empty.data.quota?.leadSearchesUsed], [10, 1])
  assert.deepEqual(await usage(email), { credits: 10, searches: 1 }, 'bara den tomma sökningens reservation återförs')

  // I koden: reservationen markeras som hanterad innan varje egen återföring (0 resultat, tidsgräns och 429),
  // och finally återför bara ohanterade reservationer
  const source = readFileSync(path.join(PROJECT_ROOT, 'lib/leads/scbSearch.ts'), 'utf8')
  const body = source.slice(source.indexOf('let settled = false'))
  assert.ok(body.indexOf('settled = true') < body.indexOf('emptyResult('), 'hanterad före återföringen vid 0 resultat')
  const timeout = body.slice(body.indexOf('if (err instanceof SearchTimeoutError)'))
  assert.ok(timeout.indexOf('settled = true') < timeout.indexOf('refundUsage('), 'hanterad före återföringen vid tidsgräns')
  assert.match(body, /\} finally \{\s*if \(!settled\) await refundUsage\(reserved\.reservation\)\s*\}/)
  const limited = body.slice(body.indexOf('if (isRateLimited(err))'))
  assert.ok(limited.indexOf('settled = true') < limited.indexOf('refundUsage('), 'hanterad före återföringen vid 429')
  assert.equal((source.match(/refundUsage\(/g) ?? []).length, 4, 'bara i emptyResult, vid tidsgräns, vid 429 och i finally')
})

test('misslyckad återföring: inget påstående om att krediterna återförts, felet loggas', async () => {
  const email = 'kredit-misslyckad@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  // Förbrukningsraden försvinner efter reservationen: återföringen kan inte bekräftas av databasen
  duringScan = async () => { await db.query('DELETE FROM usage_counters WHERE user_id = (SELECT id FROM users WHERE email = $1)', [email]) }
  const logged: string[] = []
  const original = console.error
  console.error = (...args: unknown[]) => { logged.push(args.map(String).join(' ')) }
  let result: Awaited<ReturnType<typeof search>>
  try {
    result = await search(cookie)
  } finally {
    console.error = original
  }
  assert.equal(result.status, 200)
  assert.equal(result.data.refunded, false)
  assert.doesNotMatch(result.data.message, /Inga krediter/)
  assert.match(result.data.message, /Krediterna för sökningen kunde inte återföras automatiskt\. Kontakta oss så rättar vi det\.$/)
  assert.equal(result.data.quota, undefined, 'inget saldo som inte stämmer')
  assert.equal(result.data.searchId, null)
  assert.ok(logged.some(l => l.includes('Kunde inte återföra krediter')), 'felet loggas')
  assert.ok(logged.some(l => l.includes('Tom SCB-sökning: krediterna kunde inte återföras')))
})

test('begränsat urval med 0 resultat återförs och beskrivs inte som att inga företag finns', async () => {
  const email = 'kredit-begransat@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const filler = Array.from({ length: 5000 }, (_, i) => ({ ...ae(200000 + i), primarNaringsgren: { naringsgren: '47110' } }))
  mockFetch(url => {
    if (!url.startsWith(SCB)) return undefined
    const p = url.slice(SCB.length)
    const [pathname, query = ''] = p.split('?')
    if (pathname === '/arbetsstallen/kommun/1480/count') return Response.json({ count: 10 })
    if (pathname === '/arbetsstallen/kommun/1480') {
      const page = Number(new URLSearchParams(query).get('cursorId') ?? 0)
      return Response.json({ pagination: { nextCursorId: page + 1, limit: 5000, hasMore: true }, arbetsstallen: filler })
    }
    return mockScbResponse(p)
  })
  const { data } = await search(cookie, { sizeClass: '10-49' })
  assert.equal(data.refunded, true)
  assert.match(data.message, /i den del av registret som hann läsas/)
  assert.match(data.message, /Urvalet är begränsat/)
  assert.match(data.message, /Inga krediter eller leadsökningar har förbrukats\.$/)
  assert.doesNotMatch(data.message, /för vald bransch\./)
  assert.deepEqual(await usage(email), { credits: 0, searches: 0 })
})

test('samtidiga sökningar: en i taget per konto, och saldot blir rätt', async () => {
  const email = 'kredit-samtidig@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  // Båda anropen startar innan något svar kommit (kommunlistan väntar en stund)
  duringScan = () => new Promise(resolve => setTimeout(resolve, 50))
  const [a, b] = await Promise.all([search(cookie), search(cookie)])
  assert.deepEqual([a.status, b.status].sort(), [200, 409], 'låset: bara en sökning åt gången')
  const done = a.status === 200 ? a : b
  assert.equal(done.data.refunded, true)
  assert.deepEqual(await usage(email), { credits: 0, searches: 0 })
  // Efter låset: en sökning med resultat debiteras som vanligt
  duringScan = null
  withRows(1)
  assert.equal((await search(cookie)).data.leads.length, 1)
  assert.deepEqual(await usage(email), { credits: 10, searches: 1 })
})
