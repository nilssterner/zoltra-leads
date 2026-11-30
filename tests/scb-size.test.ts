import { fetchCalls, mockFetch, resetFetchCalls } from './setup'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { request, startTestDatabase, load, createVerifiedUser, PROJECT_ROOT, type TestDb } from './helpers'
import { mockScbResponse } from '@/lib/mock/scb'
import LeadCard from '@/components/LeadCard'
import { searchLabel } from '@/components/SearchHistory'
import { SIZE_FILTERS, SIZE_SORTS, matchesSizeFilter, parseSizeFilter, parseSizeSort, sizeGroup, sizeSortResultLabel } from '@/lib/leads/scbSize'
import type * as ScbSearch from '@/lib/leads/scbSearch'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as SearchRoute from '@/app/api/searches/[id]/route'
import type * as Scb from '@/lib/leads/scb'
import type { LeadSearchSummary } from '@/lib/leadSearches'

// SCB: storleksfilter (före urvalet av 20), deterministisk sortering, ogiltiga postnummer och begränsat urval.
// Mockade SCB-svar – inga riktiga anrop, inga AI-anrop.

const SCB = 'https://apiafr.scb.se/v1'
let db: TestDb
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let findLeads: typeof FindLeadsRoute.POST
let one: typeof SearchRoute
let scb: typeof Scb
// Egna arbetsställen i Göteborg (kommunlistan); null = standardtestdatan
let goteborg: ((cursor: string | null) => { rows: Record<string, unknown>[]; next: number | null }) | null = null

before(async () => {
  const started = await startTestDatabase()
  db = started.db
  stopDb = started.stop
  Object.assign(process.env, { SCB_API_KEY: 'test-scb-nyckel', ZOLTRA_SCB_MIN_INTERVAL_MS: '0', ZOLTRA_LEAD_SOURCE: 'scb', ZOLTRA_SEARCH_HISTORY_UNVERIFIED: '1' })
  authRoute = load('@/app/api/auth/[...all]/route')
  findLeads = load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST
  one = load('@/app/api/searches/[id]/route')
  scb = load('@/lib/leads/scb')
})
after(async () => {
  for (const key of ['SCB_API_KEY', 'ZOLTRA_SCB_MIN_INTERVAL_MS', 'ZOLTRA_LEAD_SOURCE', 'ZOLTRA_SEARCH_HISTORY_UNVERIFIED']) delete process.env[key]
  mockFetch(null)
  await stopDb()
})
beforeEach(() => {
  resetFetchCalls()
  goteborg = null
  scb.clearScbCache()
  mockFetch(url => {
    if (!url.startsWith(SCB)) return undefined
    const p = url.slice(SCB.length)
    const [pathname, query = ''] = p.split('?')
    if (goteborg && pathname === '/arbetsstallen/kommun/1480/count') return Response.json({ count: 10 })
    if (goteborg && pathname === '/arbetsstallen/kommun/1480') {
      const { rows, next } = goteborg(new URLSearchParams(query).get('cursorId'))
      return Response.json({ pagination: { nextCursorId: next, limit: 5000, hasMore: next != null }, arbetsstallen: rows })
    }
    return mockScbResponse(p)
  })
})

// Arbetsställe i Göteborg inom testdatans restaurangkod (56110)
const ae = (cfarNr: number, ben: string, anstKl: string | undefined, adr: Record<string, string> = {}) => ({
  cfarNr, peOrgNr: `16556${String(cfarNr).padStart(7, '0')}`, ben,
  primarNaringsgren: { rangordning: 1, naringsgren: '56110', andelProcent: 100 },
  belagenhetsadress: { lan: '14', kommun: '1480', bGatuAdress: `Gatan ${cfarNr}`, bPostNr: '411 01', bPostOrt: 'Göteborg', ...adr },
  aeStat: '1', ...(anstKl === undefined ? {} : { anstKl }), reklamSparrTyp: 1, telefonSparrTyp: 1, epostSparrTyp: 1,
})
const single = (rows: Record<string, unknown>[]) => () => ({ rows, next: null })
const SEARCH = { leadIndustry: 'restaurangverksamhet', searchCity: 'Göteborg', searchRadiusKm: 10 }
type Lead = { id: string; name: string; address: string; sizeClass: string | null }
const search = async (cookie: string, extra: Record<string, unknown> = {}) => {
  const res = await findLeads(request('/api/find-leads', { body: { ...SEARCH, ...extra }, cookie }))
  return { status: res.status, data: await res.json() as { leads: Lead[]; message: string; truncated: boolean; sizeClass: string; searchId: string | null } }
}
const credits = async (email: string) => Number((await db.query<{ c: number }>(
  `SELECT COALESCE(SUM(credits_used), 0)::int AS c FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = $1`, [email])).rows[0].c)

test('storleksgrupper enligt SCB:s kodtabell: 0 anställda = kod 1, 1–9 = 2–3, 10–49 = 4–5, 50+ = 6–16; kod 0 bara i Alla', () => {
  assert.deepEqual(SIZE_FILTERS.map(f => f.label), ['Alla storlekar', '0 anställda', '1–9 anställda', '10–49 anställda', '50+ anställda'])
  const codes = (filter: Parameters<typeof matchesSizeFilter>[1]) => Array.from({ length: 17 }, (_, kod) => kod).filter(kod => matchesSizeFilter(String(kod), filter))
  assert.deepEqual(codes('0'), [1])
  assert.deepEqual(codes('1-9'), [2, 3])
  assert.deepEqual(codes('10-49'), [4, 5])
  assert.deepEqual(codes('50+'), [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
  assert.equal(codes('all').length, 17, 'alla koder, även uppgift saknas')
  // Saknad eller okänd storlek ingår bara i Alla storlekar
  for (const missing of [undefined, null, '', '0', 'x', '17', 0]) {
    assert.equal(matchesSizeFilter(missing, 'all'), true)
    for (const f of ['0', '1-9', '10-49', '50+'] as const) assert.equal(matchesSizeFilter(missing, f), false, `${String(missing)} i ${f}`)
  }
  // Både text (listdata) och tal (fullformat) godtas
  assert.equal(matchesSizeFilter(5, '10-49'), true)
  assert.equal(parseSizeFilter('10-49'), '10-49')
  for (const bad of [undefined, '', 'stora', 50, '1–9']) assert.equal(parseSizeFilter(bad), 'all')
  assert.deepEqual(['2', '5', '6', '16', '1', '0', undefined].map(sizeGroup), [0, 0, 1, 1, 2, 3, 3])
})

test('storleksfiltret tillämpas före urvalet av 20 – utan extra SCB-anrop och med samma krediter', async () => {
  const email = 'storlek-fore@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  // 22 arbetsställen med 10–19 anställda går före de två med 100–199 anställda i standardsorteringen
  goteborg = single([
    ...Array.from({ length: 22 }, (_, i) => ae(5000 + i, `Mellan ${String(i).padStart(2, '0')}`, '4')),
    ae(6001, 'Stor Ett', '7'), ae(6002, 'Stor Två', '7'),
  ])
  const all = await search(cookie)
  assert.equal(all.data.leads.length, 20)
  assert.ok(!all.data.leads.some(l => l.name.startsWith('Stor')), 'utan filter når de stora inte de 20 första')
  const callsAll = fetchCalls.length

  resetFetchCalls()
  scb.clearScbCache()
  const big = await search(cookie, { sizeClass: '50+' })
  assert.equal(big.status, 200)
  assert.deepEqual(big.data.leads.map(l => l.name), ['Stor Ett', 'Stor Två'], 'filtret före begränsningen till 20')
  assert.equal(big.data.sizeClass, '50+')
  assert.match(big.data.message, /^Hittade 2 arbetsställen med 50\+ anställda i Göteborg kommun\.$/)
  assert.equal(fetchCalls.length, callsAll, 'lika många SCB-anrop med och utan filter')
  assert.ok(fetchCalls.every(u => u.startsWith(SCB)), 'bara SCB – ingen AI eller annan tjänst')

  assert.equal(await credits(email), 20, '10 krediter per sökning som tidigare, filtret kostar inget extra')

  // Free-planen har två sökningar: nästa par med ett nytt konto
  const other = await createVerifiedUser(authRoute, 'storlek-fore-2@example.se')
  const small = await search(other, { sizeClass: '10-49' })
  assert.equal(small.data.leads.length, 20)
  assert.ok(small.data.leads.every(l => l.sizeClass === '10-19 anställda (testdata)'))
  // Okänt filter = alla storlekar
  assert.equal((await search(other, { sizeClass: 'jättestora' })).data.leads.length, 20)
  assert.equal(await credits('storlek-fore-2@example.se'), 20)
})

test('sortering: närmaste kommun, sedan 1–49, 50+, 0 anställda, okänd storlek; giltig adress, storlek och namn inom gruppen', async () => {
  const cookie = await createVerifiedUser(authRoute, 'storlek-sortering@example.se')
  goteborg = single([
    ae(7001, 'Okänd storlek', undefined),
    ae(7002, 'Uppgift saknas', '0'),
    ae(7003, 'Noll anställda', '1'),
    ae(7004, 'Stor', '6'),
    ae(7005, 'Liten B', '2'),
    ae(7006, 'Liten A', '2'),
    ae(7007, 'Mellan ogiltigt postnummer', '5', { bPostNr: '00000' }),
    ae(7008, 'Mellan', '4'),
    ae(7009, 'Mycket stor', '9'),
  ])
  const { data } = await search(cookie)
  assert.deepEqual(data.leads.map(l => l.name), [
    'Mellan', 'Liten A', 'Liten B', // 1–49 med giltig adress: större först, sedan namn
    'Mellan ogiltigt postnummer', // 1–49 med ogiltig adress efter de giltiga, trots större storleksklass
    'Mycket stor', 'Stor', // 50+
    'Noll anställda', // 0 anställda
    'Okänd storlek', 'Uppgift saknas', // okänd storlek (saknas eller kod 0)
  ])
  // Kod 0 ("Uppgift saknas") visas inte som en storlek
  assert.equal(data.leads.find(l => l.name === 'Uppgift saknas')!.sizeClass, null)
  assert.equal(data.leads.find(l => l.name === 'Noll anställda')!.sizeClass, '0 anställda (testdata)')
  // Samma indata ger alltid samma ordning (ingen slump)
  scb.clearScbCache()
  assert.deepEqual((await search(cookie)).data.leads.map(l => l.name), data.leads.map(l => l.name))
})

test('ogiltigt postnummer: visas inte, gata och ort behålls och arbetsstället tas inte bort', async () => {
  assert.equal(scb.validPostNr('411 01'), '411 01')
  assert.equal(scb.validPostNr('41101'), '41101')
  for (const bad of ['00000', '000 00', '0', '1234', '123456', 'abcde', '', null, undefined]) assert.equal(scb.validPostNr(bad), null, String(bad))
  assert.equal(scb.workplaceAddress({ bGatuAdress: 'Storgatan 1', bPostNr: '00000', bPostOrt: 'Göteborg' }), 'Storgatan 1, Göteborg')
  assert.equal(scb.workplaceAddress({ bGatuAdress: '', bPostNr: '00000', bPostOrt: 'Göteborg' }), 'Göteborg')
  assert.equal(scb.workplaceAddress({ bGatuAdress: 'Storgatan 1', bPostNr: '411 01', bPostOrt: 'Göteborg' }), 'Storgatan 1, 411 01 Göteborg')

  const cookie = await createVerifiedUser(authRoute, 'storlek-postnummer@example.se')
  const sameOrg = { peOrgNr: '165560008000' }
  goteborg = single([
    ae(8001, 'Med gata', '3', { bGatuAdress: 'Hamngatan 2', bPostNr: '00000' }),
    // Samma företag, ingen gatuadress och ogiltigt postnummer: båda behålls (kan inte avgöras vara samma ställe)
    { ...ae(8002, 'Matbil Ett', '2', { bGatuAdress: '', bPostNr: '00000' }), ...sameOrg },
    { ...ae(8003, 'Matbil Två', '2', { bGatuAdress: '', bPostNr: '00000' }), ...sameOrg },
  ])
  const { data } = await search(cookie)
  const byName = (n: string) => data.leads.find(l => l.name === n)!
  assert.equal(data.leads.length, 3, 'inget arbetsställe tas bort för ett ogiltigt postnummer')
  assert.equal(byName('Med gata').address, 'Hamngatan 2, Göteborg')
  assert.equal(byName('Matbil Ett').address, 'Göteborg')
  assert.ok(data.leads.every(l => !l.address.includes('00000') && !/Besöksadress saknas/.test(l.address)))
})

test('begränsat urval: tydlig varning, och få eller inga träffar beskrivs inte som att inga företag finns', async () => {
  const { searchMessage } = load<typeof ScbSearch>('@/lib/leads/scbSearch')
  // Meddelandena
  assert.equal(searchMessage(5, 'Göteborg kommun', 'all', false), 'Hittade 5 arbetsställen i Göteborg kommun.')
  assert.equal(searchMessage(0, 'Göteborg kommun', 'all', false), 'Inga arbetsställen hittades i Göteborg kommun för vald bransch.')
  assert.equal(searchMessage(0, 'Göteborg kommun', '1-9', false), 'Inga arbetsställen med 1–9 anställda hittades i Göteborg kommun för vald bransch. Prova Alla storlekar.')
  const limitedFew = searchMessage(2, 'Göteborg kommun', '50+', true)
  assert.match(limitedFew, /^Hittade 2 arbetsställen med 50\+ anställda i Göteborg kommun\. Urvalet är begränsat: .*bara från en del av registret\. Det kan finnas fler i vald storlek/)
  const limitedNone = searchMessage(0, 'Göteborg kommun', '50+', true)
  assert.match(limitedNone, /i den del av registret som hann läsas/)
  assert.match(limitedNone, /Det kan finnas sådana arbetsställen – prova Alla storlekar/)
  assert.doesNotMatch(limitedNone, /för vald bransch\.$/)

  // Sökning som når radgränsen (4 sidor à 5 000 rader): urvalet märks som begränsat och sparas så
  const email = 'storlek-begransat@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const filler = Array.from({ length: 5000 }, (_, i) => ({ ...ae(100000 + i, `Butik ${i}`, '2'), primarNaringsgren: { naringsgren: '47110' } }))
  goteborg = cursor => {
    const page = Number(cursor ?? 0)
    return { rows: page === 0 ? [ae(9001, 'Liten Krog', '2'), ...filler.slice(1)] : filler, next: page + 1 }
  }
  const limited = await search(cookie, { sizeClass: '50+' })
  assert.equal(limited.status, 200)
  assert.equal(limited.data.leads.length, 0)
  assert.equal(limited.data.truncated, true)
  assert.match(limited.data.message, /Urvalet är begränsat/)
  assert.match(limited.data.message, /prova Alla storlekar/)
  assert.ok(fetchCalls.filter(u => u.includes('/arbetsstallen/kommun/1480?')).length === 4, 'befintlig gräns: högst 20 000 rader')
  assert.match(limited.data.message, /Inga krediter eller leadsökningar har förbrukats\.$/)
  assert.equal(limited.data.searchId, null, 'tom sökning sparas inte')
  assert.equal(await credits(email), 0, '0 resultat återförs även vid begränsat urval')
  const withResults = await search(cookie, { sizeClass: '1-9' })
  assert.equal(withResults.data.leads.length, 1)
  assert.match(withResults.data.message, /^Hittade 1 arbetsställen med 1–9 anställda i Göteborg kommun\. Urvalet är begränsat/)
  assert.equal(await credits(email), 10, 'sökning med resultat debiteras som tidigare')

  // Sparad sökning: storleksval och begränsat urval följer med när den öppnas (inga nya anrop)
  const opened = await (await one.GET(request(`/api/searches/${withResults.data.searchId}`, { cookie }), { params: Promise.resolve({ id: withResults.data.searchId! }) })).json()
  assert.equal(opened.params.sizeClass, '1-9')
  assert.equal(opened.params.truncated, true)
})

test('storleksval sparas i sökhistoriken och visas i listan; äldre sökningar utan val räknas som alla storlekar', async () => {
  const cookie = await createVerifiedUser(authRoute, 'storlek-historik@example.se')
  goteborg = single([ae(9101, 'Krog Tio', '4')])
  const { data } = await search(cookie, { sizeClass: '10-49' })
  const stored = (await db.query<{ params: Record<string, unknown> }>('SELECT params FROM lead_searches WHERE id = $1', [data.searchId])).rows[0].params
  assert.equal(stored.sizeClass, '10-49')
  assert.ok(!('truncated' in stored), 'bara när urvalet faktiskt var begränsat')
  const summary = (params: Partial<LeadSearchSummary['params']>) => ({ id: 'x', createdAt: '', message: '', count: 1,
    params: { leadIndustry: 'restaurang', searchCity: 'Göteborg', searchRadiusKm: 10, branches: [], ...params } })
  assert.equal(searchLabel(summary({ sizeClass: '10-49' })), 'restaurang · Göteborg · 10–49 anställda')
  assert.equal(searchLabel(summary({ sizeClass: 'all' })), 'restaurang · Göteborg')
  assert.equal(searchLabel(summary({})), 'restaurang · Göteborg')
})

test('gränssnittet: storleksval ersätter preciseringen i SCB-läge, kommunbaserad radie, varning och återställning vid Ny sökning', () => {
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  const between = (from: string, to: string) => page.slice(page.indexOf(from), page.indexOf(to, page.indexOf(from)))
  // SCB-läge: storleksknappar; Google Places behåller fritextpreciseringen
  assert.match(page, /\{scbMode \? \([\s\S]*SIZE_FILTERS\.map[\s\S]*\) : \([\s\S]*id="search-criteria"/)
  assert.match(page, /Antal anställda på arbetsstället enligt SCB\. Uppgiften kan vara inaktuell/)
  assert.match(page, /if \(data\?\.source\) setScbMode\(data\.source === 'scb'\)/)
  assert.match(between('const handleFindLeads', 'const handleNewSearch'), /\.\.\.\(scbMode \? \{ sizeClass: sizeFilter, sizeSort \} : \{\}\)/)
  // Ny sökning återställer storleken; begränsat urval följer sökningen
  const reset = between('const handleNewSearch', 'const handleSelectLead')
  assert.ok(reset.includes('setSizeFilter(DEFAULT_SIZE_FILTER)') && reset.includes('setSampleLimited(false)'))
  assert.match(between('const handleOpenSearch', 'const handleDeleteSearch'), /setSampleLimited\(data\.params\?\.truncated === true\)/)
  assert.match(between('const handleFindLeads', 'const handleNewSearch'), /setSampleLimited\(data\.truncated === true\)/)
  // Noll träffar: SCB:s förklaring visas, inte ett generellt "inga leads"
  assert.match(page, /if \(!hasLeads\) \{ setError\(data\.message \|\| /)
  assert.match(page, /\{sampleLimited && leadSummary && \(\s*<div role="status" className="[^"]*bg-amber-50/)
  // Radien beskrivs som kommunbaserad utan påstående om exakt avstånd
  assert.match(page, /Sökningen är kommunbaserad: hela kommuner vars mittpunkt ligger inom vald radie tas med, högst åtta\. Avståndet till varje företag är inte känt\./)
  assert.match(page, /scbMode \? 'Närliggande kommuner inom' : 'Avstånd från staden'/)

  // Leadkortet: storleken gäller arbetsstället
  const card = renderToStaticMarkup(createElement(LeadCard, { lead: { id: 'scb:1', name: 'Krog AB', address: 'Storgatan 1, Göteborg', phone: '', website: '',
    email: null, rating: null, reviewCount: null, googleMapsUrl: '', source: 'SCB', distanceKm: null, isBestMatch: false, matchReason: null,
    sourceId: 'scb', industry: 'Restaurangverksamhet', sizeClass: '10-19 anställda' } as never })).replace(/<[^>]+>/g, ' ')
  assert.match(card, /10-19 anställda på arbetsstället/)
  // Sorteringen beskrivs som sortering, inte som AI-bedömning
  const sources = readFileSync(path.join(PROJECT_ROOT, 'lib/leads/sources.ts'), 'utf8')
  assert.match(sources, /sortLabel: 'Sorterade efter närmaste kommun, sedan 1–49 anställda, 50\+, 0 anställda och okänd storlek'/)
})

// Samma arbetsställen som i standardsorteringstestet ovan
const SORT_ROWS = () => [
  ae(7001, 'Okänd storlek', undefined),
  ae(7002, 'Uppgift saknas', '0'),
  ae(7003, 'Noll anställda', '1'),
  ae(7004, 'Stor', '6'),
  ae(7005, 'Liten B', '2'),
  ae(7006, 'Liten A', '2'),
  ae(7007, 'Mellan ogiltigt postnummer', '4', { bPostNr: '00000' }),
  ae(7008, 'Mellan', '4'),
  ae(7009, 'Mycket stor', '9'),
]

test('sorteringsval: validering, etiketter och text som inte påstår någon bedömning', () => {
  assert.deepEqual(SIZE_SORTS.map(s => s.label), ['Standard', 'Mindre arbetsställen först', 'Större arbetsställen först'])
  assert.equal(parseSizeSort('small'), 'small')
  assert.equal(parseSizeSort('large'), 'large')
  for (const bad of [undefined, null, '', 'SMALL', 'relevans', 1, {}, ['small'], 'standard ']) assert.equal(parseSizeSort(bad), 'standard')
  assert.equal(sizeSortResultLabel('standard'), null)
  assert.equal(sizeSortResultLabel('small'), 'Sorterade efter närmaste kommun, sedan mindre arbetsställen först, därefter 0 anställda och okänd storlek sist')
  assert.equal(sizeSortResultLabel('large'), 'Sorterade efter närmaste kommun, sedan större arbetsställen först och okänd storlek sist')
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  assert.ok(page.includes('Sorteringen påverkar vilka 20 företag som visas först. Storleken avser arbetsstället, inte hela företaget.'))
  const sortUi = page.slice(page.indexOf('id="search-sort-label"'), page.indexOf('id="search-sort-hint"') + 200)
  assert.doesNotMatch(sortUi, /AI|relevans|behov|passar/i)
  // Ny sökning återställer valet; texten ovanför resultatet följer sökningen som gav det
  assert.match(page, /setSizeSort\(DEFAULT_SIZE_SORT\)/)
  assert.match(page, /setResultSort\(parseSizeSort\(data\.sizeSort\)\)/)
  assert.match(page, /setResultSort\(parseSizeSort\(data\.params\?\.sizeSort\)\)/)
})

test('sorteringsval: standard oförändrad, mindre och större först med okänd storlek sist, samma krediter och anrop', async () => {
  const email = 'sortering-val@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  goteborg = single(SORT_ROWS())
  const standard = await search(cookie)
  const explicit = await search(cookie, { sizeSort: 'standard' })
  const expectedStandard = ['Mellan', 'Liten A', 'Liten B', 'Mellan ogiltigt postnummer', 'Mycket stor', 'Stor', 'Noll anställda', 'Okänd storlek', 'Uppgift saknas']
  assert.deepEqual(standard.data.leads.map(l => l.name), expectedStandard)
  assert.deepEqual(explicit.data.leads, standard.data.leads, 'standard ger exakt samma resultat som utan val')
  assert.equal(await credits(email), 20)

  const other = await createVerifiedUser(authRoute, 'sortering-val-2@example.se')
  resetFetchCalls()
  scb.clearScbCache()
  const small = await search(other, { sizeSort: 'small' })
  const callsSmall = fetchCalls.length
  assert.deepEqual(small.data.leads.map(l => l.name), [
    'Liten A', 'Liten B', 'Mellan', 'Mellan ogiltigt postnummer', 'Stor', 'Mycket stor', 'Noll anställda', 'Okänd storlek', 'Uppgift saknas'])
  assert.equal((small.data as { sizeSort?: string }).sizeSort, 'small')
  resetFetchCalls()
  scb.clearScbCache()
  const large = await search(other, { sizeSort: 'large' })
  assert.deepEqual(large.data.leads.map(l => l.name), [
    'Mycket stor', 'Stor', 'Mellan', 'Mellan ogiltigt postnummer', 'Liten A', 'Liten B', 'Noll anställda', 'Okänd storlek', 'Uppgift saknas'])
  assert.equal(fetchCalls.length, callsSmall, 'inga extra SCB-anrop för sorteringen')
  assert.ok(fetchCalls.every(u => u.startsWith(SCB)), 'ingen AI eller annan tjänst')
  // Samma arbetsställen i alla tre – sorteringen tar inte bort något
  for (const d of [small.data, large.data]) assert.deepEqual(d.leads.map(l => l.id).sort(), standard.data.leads.map(l => l.id).sort())
  assert.equal(await credits('sortering-val-2@example.se'), 20, '10 krediter per sökning som tidigare')

  // Sparad i historiken och visas i listan; standard sparas inte som eget värde
  const stored = (await db.query<{ params: Record<string, unknown> }>('SELECT params FROM lead_searches WHERE id = $1', [large.data.searchId])).rows[0].params
  assert.equal(stored.sizeSort, 'large')
  const storedStd = (await db.query<{ params: Record<string, unknown> }>('SELECT params FROM lead_searches WHERE id = $1', [standard.data.searchId])).rows[0].params
  assert.ok(!('sizeSort' in storedStd))
  const summary = { id: 'x', createdAt: '', message: '', count: 1, params: { leadIndustry: 'restaurang', searchCity: 'Göteborg', searchRadiusKm: 10, branches: [], sizeSort: 'small' as const } }
  assert.equal(searchLabel(summary), 'restaurang · Göteborg · Mindre arbetsställen först')
})

test('sorteringsval: sker före begränsningen till 20, tillsammans med storleksfiltret, och ogiltigt värde blir standard', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sortering-fore@example.se')
  // 22 arbetsställen med 10–19 anställda och två med 1–4: i standard och "större först" når de små inte de 20 första
  goteborg = single([
    ...Array.from({ length: 22 }, (_, i) => ae(5100 + i, `Mellan ${String(i).padStart(2, '0')}`, '4')),
    ae(6101, 'Liten Ett', '2'), ae(6102, 'Liten Två', '2'),
  ])
  const standard = await search(cookie)
  assert.equal(standard.data.leads.length, 20)
  assert.ok(!standard.data.leads.some(l => l.name.startsWith('Liten')))
  const small = await search(cookie, { sizeSort: 'small' })
  assert.equal(small.data.leads.length, 20)
  assert.deepEqual(small.data.leads.slice(0, 2).map(l => l.name), ['Liten Ett', 'Liten Två'], 'sorteringen före begränsningen till 20')

  const other = await createVerifiedUser(authRoute, 'sortering-fore-2@example.se')
  // Storleksfiltret gäller oförändrat med sorteringsvalet
  const filtered = await search(other, { sizeClass: '1-9', sizeSort: 'large' })
  assert.deepEqual(filtered.data.leads.map(l => l.name), ['Liten Ett', 'Liten Två'])
  assert.equal(filtered.data.sizeClass, '1-9')
  // Ogiltigt värde: standardordningen, ingen avvisning och samma debitering
  const bad = await search(other, { sizeSort: { $ne: 1 } })
  assert.equal(bad.status, 200)
  assert.deepEqual(bad.data.leads.map(l => l.name), standard.data.leads.map(l => l.name))
  assert.equal((bad.data as { sizeSort?: string }).sizeSort, 'standard')
  assert.equal(await credits('sortering-fore-2@example.se'), 20)
})

test('sorteringsval: sökkommunen behåller geografisk prioritet framför större arbetsställen i grannkommuner', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sortering-geo@example.se')
  // Testdata: Falköping (5–9 anställda) och Skövde ca 30 km bort (20–49 anställda)
  const large = await search(cookie, { leadIndustry: 'restaurang', searchCity: 'Falköping', searchRadiusKm: 50, sizeSort: 'large' })
  const ids = large.data.leads.map(l => l.id)
  assert.ok(ids.includes('scb:1201'), 'grannkommunen ingår')
  assert.equal(ids[ids.length - 1], 'scb:1201', 'Skövde efter Falköping trots större storlek')
  const small = await search(cookie, { leadIndustry: 'restaurang', searchCity: 'Falköping', searchRadiusKm: 50, sizeSort: 'small' })
  assert.equal(small.data.leads[small.data.leads.length - 1].id, 'scb:1201')
})

test('mindre först: 1–4 före 0 anställda före okänd storlek, före begränsningen till 20 – 0 anställda visas fortfarande', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sortering-noll@example.se')
  // 22 arbetsställen med 0 anställda (kod 1), två med 1–4 och en med okänd storlek
  goteborg = single([
    ...Array.from({ length: 22 }, (_, i) => ae(5200 + i, `Noll ${String(i).padStart(2, '0')}`, '1')),
    ae(6201, 'Liten Ett', '2'), ae(6202, 'Liten Två', '2'), ae(6203, 'Okänd', undefined),
  ])
  const small = await search(cookie, { sizeSort: 'small' })
  const names = small.data.leads.map(l => l.name)
  assert.equal(names.length, 20)
  assert.deepEqual(names.slice(0, 2), ['Liten Ett', 'Liten Två'], '1–4 anställda först, trots 22 med 0 anställda')
  assert.deepEqual(names.slice(2), Array.from({ length: 18 }, (_, i) => `Noll ${String(i).padStart(2, '0')}`), '0 anställda visas efter dem')
  assert.ok(!names.includes('Okänd'), 'okänd storlek sist (utanför de 20)')
  // Utan begränsning: 0 anställda före okänd storlek
  const other = await createVerifiedUser(authRoute, 'sortering-noll-2@example.se')
  goteborg = single([ae(6301, 'Okänd', undefined), ae(6302, 'Noll', '1'), ae(6303, 'Femtio', '6'), ae(6304, 'Liten', '2')])
  assert.deepEqual((await search(other, { sizeSort: 'small' })).data.leads.map(l => l.name), ['Liten', 'Femtio', 'Noll', 'Okänd'])
  assert.equal(await credits('sortering-noll@example.se'), 10)
})
