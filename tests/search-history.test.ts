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
import { issueContactGrant, CONTACT_GRANT_TTL_MS } from '@/lib/leads/contactGrant'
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
const contactReq = async (body: Record<string, unknown>, cookie: string) => {
  const res = await contact(request('/api/find-leads/contact', { body, cookie }))
  return { status: res.status, body: await res.json() }
}
/** Uppslag hos SCB för ett enskilt arbetsställe (kontaktuppgifter) */
const scbContactCalls = () => fetchCalls.filter(u => /\/arbetsstallen\/\d+\/full/.test(u)).length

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
    // Standard: SCB har inte godkänt export – sökhistoriken med SCB-uppgifter ingår inte
    assert.equal(saved.export, false, 'SCB-export avstängd tills villkoren tillåter den')
    assert.deepEqual((await account.exportUserData(uid)).leadSearches, [])
    // Mekanismen: med exporträtt ingår sökningen med källhänvisning
    policy.export = true
    const exported = await account.exportUserData(uid)
    assert.deepEqual(exported.leadSearches.map(s => s.id), [searchId])
    assert.deepEqual(exported.leadSearches.map(s => (s as { source_attribution?: string }).source_attribution),
      ['Källa: SCB:s allmänna företagsregister. Egen bearbetning av Zoltra.'], 'källhänvisning för SCB-sökningar i exporten')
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

test('knappen Sökhistorik: visar sparade sökningar, tomt tillstånd och styrd öppning', () => {
  const search = { id: 's1', createdAt: '2026-11-05T10:00:00.000Z', message: '', count: 12,
    params: { leadIndustry: 'IT-konsult', searchCity: 'Stockholm', searchRadiusKm: 25, branches: [] } }
  const render = (props: object) => renderToStaticMarkup(createElement(SearchHistory, { searches: [], onOpen: () => {}, onDelete: () => {}, ...props }))
    .replace(/<!-- -->/g, '')
  // Bransch, ort, antal hittade leads och datum; öppen när knappen använts
  const list = render({ searches: [search], open: true, showEmpty: true })
  assert.match(list, /<details id="search-history"[^>]*open=""/)
  assert.match(list, /IT-konsult · Stockholm/)
  assert.match(list, /12 hittade leads, 2026-11-05/)
  assert.match(list, /Sparas i 30 dagar \(högst 20 sökningar\)\. Att öppna en sökning kostar inga krediter\./)
  assert.doesNotMatch(list, /Inga sökningar/)
  // Tom historik: tydligt besked när användaren öppnat historiken, annars visas ingen ruta (som tidigare)
  const empty = render({ open: true, showEmpty: true })
  assert.match(empty, /Tidigare sökningar \(0\)/)
  assert.match(empty, /Inga sökningar de senaste 30 dagarna\./)
  assert.equal(render({}), '')
  // Utan styrning från sidan: stängd som tidigare
  assert.doesNotMatch(render({ searches: [search] }), /open=""/)
})

test('sidan: Sökhistorik bredvid Ny sökning, inaktiv under sökning, läser bara historiken och ger en enda lista', () => {
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  const between = (a: string, b: string) => page.slice(page.indexOf(a), page.indexOf(b, page.indexOf(a)))
  const buttons = between('{/* Ny sökning (när profilen', '{/* Kvotvisning')
  // Knapptexterna (en egen rad i JSX), i samma rad av knappar
  assert.ok(buttons.indexOf('Sökhistorik\n') > 0 && buttons.indexOf('Sökhistorik\n') < buttons.indexOf('Ny sökning\n'), 'knapparna står bredvid varandra')
  assert.equal((buttons.match(/disabled=\{loading\}/g) ?? []).length, 2, 'båda inaktiva under pågående sökning')
  assert.match(buttons, /flex flex-wrap justify-end gap-2/, 'radbryts på smala skärmar')
  const handler = between('const showSearchHistory', 'const handleNewSearch')
  for (const call of ['if (loading || !user) return', "setActiveTab('leads')", 'setHistoryOpen(true)', 'setHistoryRequested(true)', 'await loadSearchHistory()']) {
    assert.ok(handler.includes(call), call)
  }
  // Ingen sökning, inget kontaktuppslag och ingen öppnad sökning – bara listan hämtas (GET /api/searches)
  assert.doesNotMatch(handler, /find-leads|loadContacts|handleOpenSearch|setLeadResults|reserve|setQuota/)
  assert.match(between('const loadSearchHistory', 'useEffect('), /fetch\('\/api\/searches'\)/)
  // En öppnad sökning återställs ur historiken utan nya kontaktuppslag
  assert.doesNotMatch(between('const handleOpenSearch', 'const handleDeleteSearch'), /loadContacts|find-leads/)
  // En enda historiklista, styrd av knappen
  assert.equal((page.match(/<SearchHistory\b/g) ?? []).length, 1)
  assert.match(page, /open=\{historyOpen\} onToggle=\{setHistoryOpen\} showEmpty=\{historyRequested\}/)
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

// ─── Behörighet för kontaktuppslag ──────────────────────────────────────────

test('kontaktuppslag utan egen sökning nekas (403) utan SCB-anrop: godtyckliga id, påhittat eller främmande searchId', async () => {
  const cookie = await createVerifiedUser(authRoute, 'kontakt-obehorig@example.se')
  resetFetchCalls()
  for (const body of [
    { id: 'scb:1001' },
    { id: 'scb:1001', searchId: null },
    { id: 'scb:1001', searchId: 'inte-ett-id' },
    { id: 'scb:1001', searchId: '00000000-0000-0000-0000-000000000000' },
    { id: 'scb:1001', grant: 'påhittad' },
    { id: 'scb:1001', grant: 'eyJ2IjoxfQ.abc' },
    { id: 'scb:1001', grant: 12 },
  ]) {
    const res = await contactReq(body, cookie)
    assert.equal(res.status, 403, JSON.stringify(body))
    assert.equal(res.body.reason, 'forbidden')
  }
  assert.equal(scbContactCalls(), 0, 'inga SCB-anrop för obehöriga uppslag')
  assert.equal(await credits('kontakt-obehorig@example.se'), 0)
  assert.equal((await contactReq({ id: 'scb:1001' }, '')).status, 401)
})

test('lyckad sökning ger behörighet för exakt sina företag; fungerar även när sökhistoriken är avstängd', async () => {
  const cookie = await createVerifiedUser(authRoute, 'kontakt-sok@example.se')
  const data = await search(cookie)
  assert.equal(typeof data.contactGrant, 'string')
  assert.equal(await credits('kontakt-sok@example.se'), 10)

  // Behörigheten räcker utan searchId, och uppslagen kostar inga krediter
  resetFetchCalls()
  const ok = await contactReq({ id: data.leads[0].id, grant: data.contactGrant }, cookie)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.contactStatus, 'loaded')
  assert.equal(scbContactCalls(), 1)
  assert.equal(await credits('kontakt-sok@example.se'), 10, 'kontaktuppslag kostar inga krediter')

  // Ett id utanför sökningen nekas trots giltig behörighet
  const ids = new Set(data.leads.map((l: { id: string }) => l.id))
  const outside = ['scb:1003', 'scb:1004', 'scb:9999', 'scb:1'].find(id => !ids.has(id))!
  resetFetchCalls()
  assert.equal((await contactReq({ id: outside, grant: data.contactGrant, searchId: data.searchId }, cookie)).status, 403)
  assert.equal(scbContactCalls(), 0)

  // Sökhistoriken avstängd: inget searchId, men kontaktuppgifterna hämtas ändå direkt efter sökningen
  try {
    delete process.env.ZOLTRA_SEARCH_HISTORY_UNVERIFIED
    const off = await search(cookie)
    assert.equal(off.searchId, null)
    assert.equal((await contactReq({ id: off.leads[0].id, grant: off.contactGrant, searchId: null }, cookie)).status, 200)
    // Utan historik godtas inte heller den tidigare sparade sökningen som behörighet
    assert.equal((await contactReq({ id: data.leads[0].id, searchId: data.searchId }, cookie)).status, 403)
  } finally {
    process.env.ZOLTRA_SEARCH_HISTORY_UNVERIFIED = '1'
  }
})

test('behörigheten går inte att flytta, ändra eller återanvända efter att den löpt ut', async () => {
  const cookieA = await createVerifiedUser(authRoute, 'kontakt-a@example.se')
  const cookieB = await createVerifiedUser(authRoute, 'kontakt-b@example.se')
  const data = await search(cookieA)
  const id = data.leads[0].id
  const [payload, signature] = (data.contactGrant as string).split('.')
  resetFetchCalls()

  // Annat konto med A:s behörighet och A:s sökning
  assert.equal((await contactReq({ id, grant: data.contactGrant, searchId: data.searchId }, cookieB)).status, 403)
  // Ändrad behörighet: fler id eller annat konto, med den gamla signaturen
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  for (const changed of [{ ...decoded, ids: [...decoded.ids, 1003, 1004] }, { ...decoded, u: await userId('kontakt-b@example.se') }]) {
    const forged = `${Buffer.from(JSON.stringify(changed)).toString('base64url')}.${signature}`
    assert.equal((await contactReq({ id: 'scb:1003', grant: forged }, cookieA)).status, 403)
    assert.equal((await contactReq({ id, grant: forged }, cookieB)).status, 403)
  }
  // Signerad med fel nyckel
  const saved = process.env.BETTER_AUTH_SECRET
  process.env.BETTER_AUTH_SECRET = 'en-annan-nyckel-som-inte-ar-serverns-0123456789'
  const wrongKey = issueContactGrant(await userId('kontakt-a@example.se'), [id])
  process.env.BETTER_AUTH_SECRET = saved
  assert.equal((await contactReq({ id, grant: wrongKey }, cookieA)).status, 403)
  // Utgången behörighet (24 timmar)
  const expired = issueContactGrant(await userId('kontakt-a@example.se'), [id], Date.now() - CONTACT_GRANT_TTL_MS - 1000)
  assert.equal((await contactReq({ id, grant: expired }, cookieA)).status, 403)
  // Utan nyckel på servern godtas ingenting (fail-closed)
  try {
    delete process.env.BETTER_AUTH_SECRET
    assert.equal(issueContactGrant('u', [id]), null)
    assert.equal((await contactReq({ id, grant: data.contactGrant }, cookieA)).status, 403)
  } finally {
    process.env.BETTER_AUTH_SECRET = saved
  }
  assert.equal(scbContactCalls(), 0, 'inga SCB-anrop för nekade uppslag')
})

test('öppnad sökhistorik: egen sparad sökning ger behörighet tills den löper ut eller raderas', async () => {
  const cookie = await createVerifiedUser(authRoute, 'kontakt-historik@example.se')
  const data = await search(cookie)
  const id = data.leads[1].id
  // Utan behörighet från sökningen (t.ex. efter omladdning): sökhistoriken räcker
  const ok = await contactReq({ id, searchId: data.searchId }, cookie)
  assert.equal(ok.status, 200)
  const stored = (await (await open(data.searchId, cookie)).json()).contacts
  assert.ok(stored[id], 'sparas i sökningen som tidigare')

  await db.query(`UPDATE lead_searches SET created_at = NOW() - INTERVAL '31 days' WHERE id = $1`, [data.searchId])
  assert.equal((await contactReq({ id, searchId: data.searchId }, cookie)).status, 403, 'äldre än 30 dagar')
  await db.query(`UPDATE lead_searches SET created_at = NOW() WHERE id = $1`, [data.searchId])
  assert.equal((await one.DELETE(request(`/api/searches/${data.searchId}`, { method: 'DELETE', cookie }), params(data.searchId))).status, 200)
  assert.equal((await contactReq({ id, searchId: data.searchId }, cookie)).status, 403, 'raderad')
})

test('sparandet av sökhistoriken misslyckas: behörigheten gäller ändå; misslyckad sökning ger ingen behörighet', async () => {
  const cookie = await createVerifiedUser(authRoute, 'kontakt-sparfel@example.se')
  await db.query('ALTER TABLE lead_searches RENAME TO lead_searches_tillfalligt')
  let data
  try {
    data = await search(cookie)
  } finally {
    await db.query('ALTER TABLE lead_searches_tillfalligt RENAME TO lead_searches')
  }
  assert.equal(data.searchId, null, 'sparandet misslyckades')
  assert.equal((await contactReq({ id: data.leads[0].id, grant: data.contactGrant }, cookie)).status, 200)
  assert.equal(await credits('kontakt-sparfel@example.se'), 10, 'sökningen kostar som vanligt')

  scbFail = true
  const res = await findLeads(request('/api/find-leads', { body: SEARCH, cookie }))
  assert.equal(res.status, 503)
  assert.equal((await res.json()).contactGrant, undefined, 'ingen behörighet när sökningen misslyckas')
  assert.equal(await credits('kontakt-sparfel@example.se'), 10, 'krediterna återförs')
})

test('gränssnittet skickar sökningens behörighet med kontaktuppslagen', () => {
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  assert.match(page, /loadContacts\(data\.leads, data\.searchId \?\? null, data\.contactGrant \?\? null\)/)
  assert.match(page, /JSON\.stringify\(\{ id, searchId, grant \}\)/)
})

test('behörigheten innehåller bara konto-id, arbetsställenas nummer och giltighetstid – inga namn eller kontaktuppgifter', async () => {
  const cookie = await createVerifiedUser(authRoute, 'kontakt-innehall@example.se')
  const data = await search(cookie)
  const [payload] = (data.contactGrant as string).split('.')
  const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  assert.deepEqual(Object.keys(decoded).sort(), ['exp', 'ids', 'u', 'v'])
  assert.equal(decoded.u, await userId('kontakt-innehall@example.se'))
  assert.deepEqual(decoded.ids, data.leads.map((l: { id: string }) => Number(l.id.slice(4))))
  assert.ok(!payload.includes('@') && !/[a-zåäö]{4,}\s/i.test(Buffer.from(payload, 'base64url').toString('utf8')))
  const hours = (decoded.exp - Date.now()) / 3_600_000
  assert.ok(hours > 23.9 && hours <= 24, 'gäller i 24 timmar')
})

test('gränssnittet: 403 ger ett tydligt besked, stoppar fler uppslag, och byte eller radering av resultat avbryter uppslagen', () => {
  const card = renderToStaticMarkup(createElement(LeadCard, { lead: { id: 'scb:1', name: 'Bageri AB', address: '', phone: '', website: '', email: null,
    rating: null, reviewCount: null, googleMapsUrl: '', source: 'SCB', distanceKm: null, isBestMatch: false, matchReason: null,
    sourceId: 'scb', contactStatus: 'forbidden' } }))
  assert.match(card, /behörigheten gäller i 24 timmar\. Gör en ny sökning/)
  assert.doesNotMatch(card, /lämnas inte ut/)

  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  assert.match(page, /res\?\.status === 403\) \{ forbidden = true/)
  const loader = page.slice(page.indexOf('const loadContacts'), page.indexOf('const handleFindLeads'))
  assert.equal((loader.match(/run !== contactRun\.current/g) ?? []).length, 2, 'kontroll före och efter varje uppslag')
  for (const fn of ['const handleFindLeads', 'const handleOpenSearch', 'clearDisplayedSearch: () =>', 'const clearAll']) {
    const start = page.indexOf(fn)
    assert.ok(page.slice(start, start + 700).includes('contactRun.current++'), `${fn} avbryter pågående uppslag`)
  }
})

test('nytt kontaktuppslag via sparad sökning: bara ägaren, inga krediter; andra får 403 utan SCB-anrop', async () => {
  const cookieA = await createVerifiedUser(authRoute, 'hist-retry-a@example.se')
  const cookieB = await createVerifiedUser(authRoute, 'hist-retry-b@example.se')
  const { searchId, leads } = await search(cookieA)
  assert.equal(await credits('hist-retry-a@example.se'), 10)
  const retry = (cookie: string, sid: unknown) => contact(request('/api/find-leads/contact', { body: { id: leads[0].id, searchId: sid }, cookie }))

  // Ägaren: utan behörighet från sökningen (t.ex. öppnad ur historiken) räcker den egna sparade sökningen
  for (let i = 0; i < 2; i++) {
    const res = await retry(cookieA, searchId)
    assert.equal(res.status, 200)
    assert.equal((await res.json()).contactStatus, 'loaded')
  }
  assert.equal(await credits('hist-retry-a@example.se'), 10, 'nya försök kostar inga krediter')

  // Annan användare med A:s sökning, ogiltigt id eller ingen sökning: 403 och inget anrop till SCB
  resetFetchCalls()
  for (const sid of [searchId, 'inte-ett-id', null]) assert.equal((await retry(cookieB, sid)).status, 403, String(sid))
  assert.equal((await retry('', searchId)).status, 401)
  assert.deepEqual(fetchCalls, [], 'inga SCB-anrop utan behörighet')
  assert.equal(await credits('hist-retry-b@example.se'), 0)
})
