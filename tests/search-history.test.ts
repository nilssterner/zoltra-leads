import { fetchCalls, mockFetch, resetFetchCalls } from './setup'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BASE, PROJECT_ROOT, request, startTestDatabase, load, createVerifiedUser, type TestDb } from './helpers'
import { mockScbResponse } from '@/lib/mock/scb'
import SearchHistory from '@/components/SearchHistory'
import LeadCard from '@/components/LeadCard'
import { restoreSearchLeads } from '@/lib/leads/selection'
import ConfirmDeleteSearchDialog from '@/components/ConfirmDeleteSearchDialog'
import { deleteSavedSearch } from '@/lib/leads/searchDeletion'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as ContactRoute from '@/app/api/find-leads/contact/route'
import type * as SearchesRoute from '@/app/api/searches/route'
import type * as SearchRoute from '@/app/api/searches/[id]/route'
import type * as CronRoute from '@/app/api/cron/billing-sync/route'
import type * as LeadSearches from '@/lib/leadSearches'
import type * as Account from '@/lib/account'
import type * as Sources from '@/lib/leads/sources'
import type * as Scb from '@/lib/leads/scb'

// Sökhistorik: sparas efter lyckad sökning, öppnas utan krediter och utan nya anrop, strikt per användare,
// 30 dagar / högst 20 per konto, följer källans policy och ingår i export och radering. Inga riktiga SCB-anrop.

const SCB = 'https://apiafr.scb.se/v1'
const SEARCH = { leadIndustry: 'restaurangverksamhet, caféverksamhet', searchCity: 'Göteborg', searchRadiusKm: 25 }
let db: TestDb
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let findLeads: typeof FindLeadsRoute.POST
let contact: typeof ContactRoute.POST
let list: typeof SearchesRoute.GET
let one: typeof SearchRoute
let history: typeof LeadSearches
let sources: typeof Sources
let scbFail = false

before(async () => {
  const started = await startTestDatabase()
  db = started.db
  stopDb = started.stop
  // SCB:s villkor är ogranskade: sökhistoriken kräver uttryckligt beslut (se lib/leadSearches.ts)
  Object.assign(process.env, { SCB_API_KEY: 'test-scb-nyckel', ZOLTRA_SCB_MIN_INTERVAL_MS: '0', ZOLTRA_LEAD_SOURCE: 'scb', ZOLTRA_SEARCH_HISTORY_UNVERIFIED: '1' })
  authRoute = load('@/app/api/auth/[...all]/route')
  findLeads = load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST
  contact = load<typeof ContactRoute>('@/app/api/find-leads/contact/route').POST
  list = load<typeof SearchesRoute>('@/app/api/searches/route').GET
  one = load('@/app/api/searches/[id]/route')
  history = load('@/lib/leadSearches')
  sources = load('@/lib/leads/sources')
})
after(async () => {
  for (const key of ['SCB_API_KEY', 'ZOLTRA_SCB_MIN_INTERVAL_MS', 'ZOLTRA_LEAD_SOURCE', 'CRON_SECRET', 'ZOLTRA_SEARCH_HISTORY_UNVERIFIED']) delete process.env[key]
  mockFetch(null)
  await stopDb()
})
beforeEach(() => {
  resetFetchCalls()
  scbFail = false
  load<typeof Scb>('@/lib/leads/scb').clearScbCache()
  mockFetch(url => {
    if (!url.startsWith(SCB)) return undefined
    const p = url.slice(SCB.length)
    if (scbFail && p.startsWith('/arbetsstallen/kommun')) return new Response('{}', { status: 500 })
    return mockScbResponse(p)
  })
})

const params = (id: string) => ({ params: Promise.resolve({ id }) })
const userId = async (email: string) => (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0].id
const credits = async (email: string) => Number((await db.query<{ c: number }>(
  `SELECT COALESCE(SUM(credits_used), 0)::int AS c FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = $1`, [email])).rows[0].c)
const rows = async (uid: string) => Number((await db.query<{ n: string }>('SELECT COUNT(*) AS n FROM lead_searches WHERE user_id = $1', [uid])).rows[0].n)
const search = async (cookie: string) => (await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))).json()
const open = async (id: string, cookie: string) => one.GET(request(`/api/searches/${id}`, { cookie }), params(id))
const contactFor = async (id: string, searchId: unknown, cookie: string) =>
  (await contact(request('/api/find-leads/contact', { body: { id, searchId }, cookie }))).json()

test('migreringen är idempotent och sökhistoriken raderas med kontot', async () => {
  const sql = readFileSync(path.join(PROJECT_ROOT, 'lib/db/lead-search-history-schema.sql'), 'utf8')
  await db.exec(sql)
  await db.exec(sql)
  await db.query(`INSERT INTO users (id, name, email, "emailVerified") VALUES ('u-hist', '', 'hist@example.se', true)`)
  await db.query(`INSERT INTO lead_searches (user_id, source, params, results) VALUES ('u-hist', 'scb', '{}', '[]')`)
  await db.query(`DELETE FROM users WHERE id = 'u-hist'`)
  assert.equal(await rows('u-hist'), 0)
})

test('lyckad sökning sparas; att öppna den kostar inga krediter och gör inga anrop; kontaktuppgifter följer med', async () => {
  const cookie = await createVerifiedUser(authRoute, 'hist-a@example.se')
  const data = await search(cookie)
  assert.ok(data.leads.length > 0)
  assert.match(data.searchId, /^[0-9a-f-]{36}$/)
  assert.equal(await credits('hist-a@example.se'), 10)

  // Kontaktuppgifter för ett lead sparas i sökningen
  const loaded = await contactFor(data.leads[0].id, data.searchId, cookie)
  assert.equal(loaded.contactStatus, 'loaded')

  const listed = await (await list(request('/api/searches', { cookie }))).json()
  assert.equal(listed.searches.length, 1)
  assert.equal(listed.searches[0].count, data.leads.length)
  assert.equal(listed.searches[0].params.searchCity, 'Göteborg')

  resetFetchCalls()
  const reopened = await (await open(data.searchId, cookie)).json()
  assert.deepEqual(fetchCalls, [], 'inga anrop till SCB eller andra tjänster')
  assert.equal(await credits('hist-a@example.se'), 10, 'inga krediter')
  assert.deepEqual(reopened.results.map((l: { id: string }) => l.id), data.leads.map((l: { id: string }) => l.id))
  const restored = restoreSearchLeads(reopened.results, reopened.contacts)
  assert.equal(restored[0].contactStatus, 'loaded')
  assert.equal(restored[0].phone, loaded.phone.value ?? '')
  assert.ok(restored.slice(1).every(l => l.contactStatus === 'not_loaded'), 'övriga hämtas inte på nytt')
})

test('ägarskap: andra användare kan varken läsa, radera eller skriva till en sökning', async () => {
  const cookieA = await createVerifiedUser(authRoute, 'hist-owner@example.se')
  const cookieB = await createVerifiedUser(authRoute, 'hist-other@example.se')
  const { searchId, leads } = await search(cookieA)

  assert.equal((await open(searchId, cookieB)).status, 404)
  assert.equal((await one.DELETE(request(`/api/searches/${searchId}`, { method: 'DELETE', cookie: cookieB }), params(searchId))).status, 404)
  assert.deepEqual((await (await list(request('/api/searches', { cookie: cookieB }))).json()).searches, [])
  assert.equal((await list(request('/api/searches'))).status, 401)
  assert.equal((await open(searchId, '')).status, 401)

  // B:s kontaktuppslag med A:s sökning sparas inte där; ett lead som inte finns i sökningen sparas inte heller
  await contactFor(leads[0].id, searchId, cookieB)
  await contactFor('scb:1003', searchId, cookieA)
  const stored = (await db.query<{ contacts: Record<string, unknown> }>('SELECT contacts FROM lead_searches WHERE id = $1', [searchId])).rows[0].contacts
  assert.deepEqual(stored, {})

  for (const bad of ['inte-ett-id', '00000000-0000-0000-0000-000000000000']) assert.equal((await open(bad, cookieA)).status, 404, bad)
  // Ägaren kan radera
  assert.equal((await one.DELETE(request(`/api/searches/${searchId}`, { method: 'DELETE', cookie: cookieA }), params(searchId))).status, 200)
  assert.equal((await open(searchId, cookieA)).status, 404)
})

test('misslyckad sökning (krediter återförs) sparas inte', async () => {
  const cookie = await createVerifiedUser(authRoute, 'hist-fail@example.se')
  scbFail = true
  const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
  assert.equal(res.status, 503)
  assert.equal(await credits('hist-fail@example.se'), 0)
  assert.equal(await rows(await userId('hist-fail@example.se')), 0)
})

test('30 dagar och högst 20 per konto; gallras även av det dagliga cron-jobbet', async () => {
  await createVerifiedUser(authRoute, 'hist-retention@example.se')
  const uid = await userId('hist-retention@example.se')
  const p = { leadIndustry: 'bageri', searchCity: 'Jönköping', searchRadiusKm: 10, branches: [] }
  for (let i = 0; i < 22; i++) await history.saveLeadSearch(uid, 'scb', p, `sökning ${i}`, [])
  assert.equal(await rows(uid), 20, 'de 20 senaste behålls')

  const old = (await history.listLeadSearches(uid))[0].id
  await db.query(`UPDATE lead_searches SET created_at = NOW() - INTERVAL '31 days' WHERE id = $1`, [old])
  assert.ok(!(await history.listLeadSearches(uid)).some(s => s.id === old), 'visas inte')
  assert.equal(await history.getLeadSearch(uid, old), null, 'kan inte öppnas')

  process.env.CRON_SECRET = 'test-cron'
  const cron = load<typeof CronRoute>('@/app/api/cron/billing-sync/route').GET
  await cron(new NextRequest(`${BASE}/api/cron/billing-sync`, { headers: { authorization: 'Bearer test-cron' } }))
  assert.equal((await db.query('SELECT 1 FROM lead_searches WHERE id = $1', [old])).rows.length, 0, 'raderad av gallringen')
})

test('licens utan skriftlig bekräftelse: ingen sökhistorik utan uttryckligt beslut, och inget visas som inte får öppnas', async () => {
  const cookie = await createVerifiedUser(authRoute, 'hist-licens@example.se')
  const uid = await userId('hist-licens@example.se')
  assert.notEqual(sources.SOURCE_POLICIES.scb.licenseStatus, 'bekräftad', 'muntligt godkännande räknas inte som bekräftat')
  const { searchId } = await search(cookie)
  try {
    delete process.env.ZOLTRA_SEARCH_HISTORY_UNVERIFIED
    assert.equal(history.searchHistoryAllowed('scb'), false)
    const data = await search(cookie)
    assert.equal(data.searchId, null, 'sparas inte')
    assert.equal(await rows(uid), 1, 'bara sökningen från innan')
    assert.deepEqual(await history.listLeadSearches(uid), [], 'tidigare sökningar visas inte')
    assert.equal((await open(searchId, cookie)).status, 404)
    assert.equal(await credits('hist-licens@example.se'), 20, 'sökningen fungerar och kostar som vanligt')
  } finally {
    process.env.ZOLTRA_SEARCH_HISTORY_UNVERIFIED = '1'
  }
})

test('källans policy: ingen lagring utan store, ingen export utan export; export och radering av konto', async () => {
  const cookie = await createVerifiedUser(authRoute, 'hist-policy@example.se')
  const uid = await userId('hist-policy@example.se')
  const policy = sources.SOURCE_POLICIES.scb
  const saved = { store: policy.store, export: policy.export }
  try {
    policy.store = false
    const data = await search(cookie)
    assert.equal(data.searchId, null, 'SCB-data sparas inte när policyn inte tillåter lagring')
    assert.equal(await rows(uid), 0)
    policy.store = true

    const { searchId } = await search(cookie)
    const account = load<typeof Account>('@/lib/account')
    const exported = await account.exportUserData(uid)
    assert.deepEqual(exported.leadSearches.map(s => s.id), [searchId])
    policy.export = false
    assert.deepEqual((await account.exportUserData(uid)).leadSearches, [], 'ingen export utan exportpolicy')
    policy.export = true

    await account.deleteUserAccount(uid)
    assert.equal(await rows(uid), 0)
  } finally {
    Object.assign(policy, saved)
  }
})

test('gränssnitt: listan har Öppna och Radera, och leads utan hämtade uppgifter märks', () => {
  const html = renderToStaticMarkup(createElement(SearchHistory, {
    searches: [{ id: 's1', createdAt: '2026-11-05T10:00:00.000Z', message: '', count: 12,
      params: { leadIndustry: 'bagerier', searchCity: 'Jönköping', searchRadiusKm: 25, branches: [] } }],
    onOpen: () => {}, onDelete: () => {},
  }))
  assert.match(html, /Tidigare sökningar \(1\)/)
  assert.match(html, /aria-label="Öppna sökningen bagerier · Jönköping"/)
  assert.match(html, /aria-label="Radera sökningen bagerier · Jönköping"/)
  assert.match(html, /kostar inga krediter/)
  assert.equal(renderToStaticMarkup(createElement(SearchHistory, { searches: [], onOpen: () => {}, onDelete: () => {} })), '')

  const card = renderToStaticMarkup(createElement(LeadCard, { lead: { id: 'scb:1', name: 'Bageri AB', address: '', phone: '', website: '', email: null,
    rating: null, reviewCount: null, googleMapsUrl: '', source: 'SCB', distanceKm: null, isBestMatch: false, matchReason: null,
    sourceId: 'scb', contactStatus: 'not_loaded' } }))
  assert.match(card, /Kontaktuppgifterna hämtades inte vid sökningen/)
})

/** Gränssnittets vy vid radering: lista, visad sökning och visade leads (som i app/page.tsx). */
function deletionView(currentSearchId: string | null) {
  const state = { searches: ['a', 'b'], currentSearchId, leads: ['lead-1', 'lead-2', 'lead-3'], summary: 'Hittade 3 företag' as string | null }
  return {
    state,
    view: {
      currentSearchId: () => state.currentSearchId,
      removeFromHistory: (id: string) => { state.searches = state.searches.filter(s => s !== id) },
      clearDisplayedSearch: () => { state.leads = []; state.summary = null; state.currentSearchId = null },
    },
  }
}
const respond = (status: number) => {
  const calls: { url: string; method?: string }[] = []
  const fetcher = async (url: string, init: RequestInit) => { calls.push({ url, method: init.method }); return { ok: status < 300, status } }
  return { calls, fetcher }
}

test('radering: den öppna sökningen tas bort ur listan och dess visade leads töms', async () => {
  const { state, view } = deletionView('a')
  const { calls, fetcher } = respond(200)
  assert.equal(await deleteSavedSearch('a', view, fetcher), null)
  assert.deepEqual(calls, [{ url: '/api/searches/a', method: 'DELETE' }], 'exakt ett DELETE-anrop')
  assert.deepEqual(state.searches, ['b'])
  assert.deepEqual(state.leads, [])
  assert.equal(state.summary, null)
  assert.equal(state.currentSearchId, null)
})

test('radering av en annan sökning tömmer inte de visade resultaten', async () => {
  const { state, view } = deletionView('a')
  assert.equal(await deleteSavedSearch('b', view, respond(200).fetcher), null)
  assert.deepEqual(state.searches, ['a'])
  assert.deepEqual(state.leads, ['lead-1', 'lead-2', 'lead-3'])
  assert.equal(state.currentSearchId, 'a')
})

test('radering: visad sökning läses efter svaret; redan borttagen (404) räknas som raderad', async () => {
  const { state, view } = deletionView('b')
  const fetcher = async () => { state.currentSearchId = 'a'; return { ok: false, status: 404 } }
  assert.equal(await deleteSavedSearch('a', view, fetcher), null)
  assert.deepEqual(state.searches, ['b'])
  assert.deepEqual(state.leads, [], 'sökningen som öppnades under tiden var den raderade')
})

test('misslyckad radering lämnar lista och resultat orörda och ger ett begripligt fel', async () => {
  for (const [status, pattern] of [[500, /kunde inte raderas just nu/], [401, /logga in igen/], [null, /internetanslutningen/]] as const) {
    const { state, view } = deletionView('a')
    const fetcher = status === null ? async () => { throw new Error('nätverksfel') } : respond(status).fetcher
    const error = await deleteSavedSearch('a', view, fetcher)
    assert.match(error ?? '', pattern, String(status))
    assert.deepEqual(state.searches, ['a', 'b'], String(status))
    assert.deepEqual(state.leads, ['lead-1', 'lead-2', 'lead-3'], String(status))
    assert.equal(state.currentSearchId, 'a', String(status))
  }
})

test('bekräftelsedialog: tillgänglig, Avbryt och Radera, fel visas och knapparna låses under radering', () => {
  const props = { label: 'bagerier · Jönköping', busy: false, error: null, onConfirm: () => {}, onCancel: () => {} }
  const html = renderToStaticMarkup(createElement(ConfirmDeleteSearchDialog, props))
  assert.match(html, /role="alertdialog"/)
  assert.match(html, /aria-modal="true"/)
  assert.match(html, /aria-labelledby="delete-search-title"/)
  assert.match(html, /id="delete-search-title"[^>]*>Radera sökningen\?</)
  assert.match(html, /aria-describedby="delete-search-desc"/)
  assert.match(html, /bagerier · Jönköping/)
  assert.match(html, />Avbryt<\/button>/)
  assert.match(html, />Radera<\/button>/)
  assert.doesNotMatch(html, /role="alert"/)

  const failed = renderToStaticMarkup(createElement(ConfirmDeleteSearchDialog, { ...props, error: 'Sökningen kunde inte raderas just nu.' }))
  assert.match(failed, /role="alert"[^>]*>Sökningen kunde inte raderas just nu\.</)
  const busy = renderToStaticMarkup(createElement(ConfirmDeleteSearchDialog, { ...props, busy: true }))
  assert.equal((busy.match(/<button[^>]*disabled/g) ?? []).length, 2)
  assert.match(busy, /Raderar…/)
})

test('gränssnitt: Radera i listan skickar inget själv; DELETE går bara via bekräftelsen', () => {
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  assert.doesNotMatch(page, /api\/searches\/[^\n]*method: 'DELETE'/, 'sidan raderar inte sökningar direkt')
  const handler = page.slice(page.indexOf('const handleDeleteSearch'), page.indexOf('const confirmDeleteSearch'))
  assert.doesNotMatch(handler, /fetch|deleteSavedSearch/)
  assert.match(page, /onConfirm=\{\(\) => void confirmDeleteSearch\(\)\}/)
})
