import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { PROJECT_ROOT } from './helpers'
import { newSearchForm, defaultExcludedSni, branchPreviewQuery, missingSearchInput, suggestedSearchCity, DEFAULT_SEARCH_RADIUS_KM } from '@/lib/newSearch'
import { firstPlace, hasMultiplePlaces, MULTIPLE_CITIES_ERROR } from '@/lib/searchSuggestions'
import type { FormData } from '@/lib/types'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import BranchPreview, { type Branch } from '@/components/BranchPreview'
import type { TermInterpretation } from '@/lib/leads/scb'

// "Ny sökning": profilen behålls, sökningen och det valda leadet töms helt och fylls inte i igen från profilen,
// inget raderas, inga krediter och inga anrop. Sena svar från en tidigare sökning visas inte.

const FILLED: FormData = {
  companyName: 'Johanssons Redovisning AB', companyDescription: 'Bokföring och lön', productService: 'Lönehantering',
  targetAudience: 'Byggföretag, elektriker', companyCity: 'Borås',
  searchCity: 'Borås', leadIndustry: 'Byggföretag, elektriker', leadCriteria: 'minst 10 anställda', searchRadiusKm: 100,
  prospectName: 'Thomas Claesson Bygg AB', prospectEmail: 'info@example.se', prospectWebsite: 'example.se',
  prospectIndustry: 'Byggande av bostadshus', prospectProblem: 'Växer snabbt',
  tone: 'Säljande', length: 'Långt', language: 'Engelska', cta: 'Telefonsamtal',
}

const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
const between = (from: string, to: string) => {
  const start = page.indexOf(from)
  assert.ok(start >= 0, from)
  return page.slice(start, page.indexOf(to, start))
}

test('ny sökning: alla sökfält töms helt (även när de var profilens förslag) och avståndet blir 25 km', () => {
  // Regression: tidigare fylldes ort och branscher i igen från profilen – med förifyllda värden syntes ingen ändring
  const next = newSearchForm(FILLED)
  assert.equal(next.searchCity, '')
  assert.equal(next.leadIndustry, '')
  assert.equal(next.leadCriteria, '')
  assert.equal(next.searchRadiusKm, DEFAULT_SEARCH_RADIUS_KM)
  assert.equal(DEFAULT_SEARCH_RADIUS_KM, 25)
  for (const key of ['prospectName', 'prospectEmail', 'prospectWebsite', 'prospectIndustry', 'prospectProblem'] as const) {
    assert.equal(next[key], '', `valt lead: ${key}`)
  }
  assert.equal(FILLED.searchCity, 'Borås', 'indata ändras inte')
})

test('ny sökning: företagsprofil och mejlinställningar behålls oförändrade', () => {
  const next = newSearchForm(FILLED)
  for (const key of ['companyName', 'companyDescription', 'productService', 'targetAudience', 'companyCity', 'tone', 'length', 'language', 'cta'] as const) {
    assert.equal(next[key], FILLED[key], key)
  }
})

test('efter ny sökning fylls formuläret inte i igen: ingen förhandsvisning eller sökning från profilens målgrupp', () => {
  const cleared = newSearchForm(FILLED)
  assert.deepEqual(branchPreviewQuery(cleared, true), { q: '', audience: '' }, 'inga SNI-branscher från målgruppen')
  assert.equal(missingSearchInput(cleared, true), 'Ange vilka branscher du vill söka efter.', 'målgruppen används inte som reserv')
  assert.equal(missingSearchInput({ ...cleared, leadIndustry: 'bageri' }, true), 'Ange i vilken stad du vill hitta kunder.')
  assert.equal(missingSearchInput({ ...cleared, leadIndustry: 'bageri', searchCity: 'Ulricehamn' }, true), null)
  // Vanlig navigering (inte tömd): målgruppen skickas bara för förslag, och utan egna branscher går det inte att söka
  assert.deepEqual(branchPreviewQuery({ leadIndustry: '', targetAudience: ' Byggföretag ' }, false), { q: '', audience: 'Byggföretag' })
  assert.equal(missingSearchInput({ ...cleared, searchCity: 'Borås' }, false), 'Ange vilka branscher du vill söka efter.')
  assert.deepEqual(Array.from(defaultExcludedSni([{ kod: '41200' }, { kod: '43210', optional: true }])), ['43210'])

  // I sidan: bara vanlig navigering till steg 2 (goToLeads) slutar visa tömt läge och föreslår ort igen; branschfältet rörs inte
  assert.equal((page.match(/setSearchCleared\(false\)/g) ?? []).length, 1)
  assert.match(between('const goToLeads', "setActiveTab('leads')"), /setSearchCleared\(false\)[\s\S]*suggestedSearchCity/)
  assert.doesNotMatch(between('const goToLeads', "setActiveTab('leads')"), /leadIndustry|suggestIndustries/, 'branschfältet fylls inte i från målgruppen')
  assert.match(between('// Förhandsvisa SCB-branscher', 'const loadSearchHistory'), /branchPreviewQuery\(formData, searchCleared\)[\s\S]*searchCleared, user\?\.id\]/)
  assert.match(between('const handleFindLeads', 'setLoading(true)'), /missingSearchInput\(formData, searchCleared, scbMode\)/)
  // Platshållarna visar inte profilens värden efter tömningen (de såg ut som ifyllda värden)
  assert.match(page, /placeholder=\{\(!searchCleared && firstPlace\(formData\.companyCity\)\) \|\| 't\.ex\. Göteborg'\}/)
  assert.match(page, /placeholder="t\.ex\. restaurang, bygg, webbyrå…"/)
  assert.doesNotMatch(page, /suggestIndustries/, 'målgruppen blir aldrig sökord eller platshållare i sidan')
})

test('ny sökning i sidan: rensar resultat, valt lead, SNI-val och varningar, går till steg 2 – raderar, anropar och debiterar inget', () => {
  const handler = between('const handleNewSearch', 'const handleSelectLead')
  for (const call of ['setFormData(prev => newSearchForm(prev))', 'setSearchCleared(true)', 'setLeadResults([])', 'setLeadSummary(null)',
    'setCurrentSearchId(null)', 'setSelectedLeadId(null)', 'setResult(null)', 'setSelectedDraft(null)', 'setBranchPreview(null)', 'setBranchTerms([])',
    'setExcludedSni(new Set())', 'setConfirmPartial(false)', 'setError(null)', "setActiveTab('leads')"]) {
    assert.ok(handler.includes(call), call)
  }
  assert.doesNotMatch(handler, /goToLeads|suggestIndustries|companyCity/, 'fylls inte i från profilen')
  // Inget anrop: ingen radering, inga krediter; historik, sparade leads och pipeline rörs inte
  assert.doesNotMatch(handler, /fetch\(|setHistory\(|setSearchHistory|setSavedLeadIds|setQuota|clearHistory|deleteSavedSearch/)
})

test('pågående betald sökning avbryts inte och sena svar återställer inte gamla resultat', () => {
  const handler = between('const handleNewSearch', 'const handleSelectLead')
  assert.match(handler, /if \(loading\) return/)
  assert.match(handler, /searchRun\.current\+\+[\s\S]*contactRun\.current\+\+/)
  const find = between('const handleFindLeads', 'const handleNewSearch')
  assert.match(find, /const run = \+\+searchRun\.current/)
  assert.ok(find.indexOf('if (run !== searchRun.current) return') < find.indexOf('setLeadResults(hasLeads'), 'sökning')
  const open = between('const handleOpenSearch', 'const handleDeleteSearch')
  assert.ok(open.indexOf('if (run !== searchRun.current) return') < open.indexOf('setLeadResults('), 'öppnad sökning')
  const preview = between('// Förhandsvisa SCB-branscher', 'const loadSearchHistory')
  assert.ok(preview.indexOf('if (cancelled) return') < preview.indexOf('setBranchPreview(branches)'), 'branschförhandsvisning')
})

test('knappen ligger under stegnavigeringen, nås från alla steg och visas även på mobil', () => {
  const nav = page.indexOf('{/* Tab nav */}')
  const quota = page.indexOf('{/* Kvotvisning')
  const start = page.indexOf('{/* Ny sökning')
  const block = page.slice(start, quota)
  assert.ok(nav >= 0 && nav < start && block.length > 0, 'direkt efter stegnavigeringen')
  assert.equal(page.slice(page.indexOf('<StepLabel n={4}'), start).replace(/\s/g, ''), '<StepLabeln={4}label="Pipeline"active={activeTab===\'outreach\'}/></button></div>')
  // Utanför flikarnas villkor: synlig i steg 1–4 när profilen är ifylld, inaktiv medan något betalt pågår
  assert.match(block, /\{\(isCompanyComplete \|\| user\) && \(\s*<div className="-mt-3 mb-4 flex flex-wrap justify-end gap-2">/)
  assert.match(block, /\{isCompanyComplete && \(\s*<button\s+type="button"\s+onClick=\{handleNewSearch\}/)
  assert.doesNotMatch(block, /activeTab ===/)
  assert.match(block, /onClick=\{handleNewSearch\}\s+disabled=\{loading\}/)
  assert.match(block, />\s*Ny sökning\s*</)
  // Ingen dold variant för små skärmar
  assert.doesNotMatch(block.slice(block.indexOf('{isCompanyComplete')), /className="[^"]*(?<![\w:-])(?:hidden|max-sm:hidden|sm:flex|md:flex)(?![\w-])/)
  assert.equal((page.match(/onClick=\{handleNewSearch\}/g) ?? []).length, 1, 'bara en knapp (inte kvar i sökformuläret)')
  // Länken till steg 1 finns kvar i steg 2
  assert.match(page, /onClick=\{\(\) => setActiveTab\('company'\)\}[^>]*>Ändra företagsprofil</)
})

test('sökort: profilens första ort föreslås, en egen sökort skrivs aldrig över, flera kommuner stoppas i SCB-läget', () => {
  // Flera verksamhetsorter får anges i profilen; bara den första föreslås som sökort
  assert.equal(suggestedSearchCity('', 'Falköping och Kungälv'), 'Falköping')
  for (const city of ['Falköping, Kungälv', 'Falköping/Kungälv', 'Falköping & Kungälv', 'Falköping eller Kungälv']) {
    assert.equal(suggestedSearchCity('  ', city), 'Falköping', city)
  }
  assert.equal(suggestedSearchCity('', 'Borås'), 'Borås')
  assert.equal(suggestedSearchCity('', ''), '')
  // Manuellt vald sökort bevaras
  assert.equal(suggestedSearchCity('Skövde', 'Falköping och Kungälv'), 'Skövde')
  assert.equal(suggestedSearchCity('Kungälv', 'Falköping och Kungälv'), 'Kungälv')
  assert.match(between('const goToLeads', "setActiveTab('leads')"), /searchCity: suggestedSearchCity\(prev\.searchCity, prev\.companyCity\)/)

  assert.equal(firstPlace(' Falköping och Kungälv '), 'Falköping')
  assert.ok(hasMultiplePlaces('Falköping och Kungälv'))
  for (const one of ['Falköping', 'Upplands Väsby', 'Upplands-Bro', 'Lilla Edet', 'Malung-Sälen', 'Göteborgs kommun']) assert.ok(!hasMultiplePlaces(one), one)

  const form = { leadIndustry: 'restaurang', targetAudience: '', searchCity: 'Falköping och Kungälv' }
  assert.equal(missingSearchInput(form, false, true), MULTIPLE_CITIES_ERROR)
  assert.equal(missingSearchInput(form, false, false), null, 'Google-läget tar emot adresser med komma')
  assert.equal(missingSearchInput({ ...form, searchCity: 'Falköping' }, false, true), null)
  // Hjälptexterna: flera orter i profilen, sökområdet väljs separat och en sökning utgår från en kommun
  assert.match(page, /Du kan ange flera orter\. Sökområdet väljer du separat i nästa steg/)
  assert.match(page, /En sökning utgår från en kommun\./)
})

test('stavningsförslag: neutral fråga med "Använd …", inga felrutor, korrekta branscher visas fortsatt', () => {
  const noop = () => {}
  const render = (branches: Branch[], terms: TermInterpretation[]) => renderToStaticMarkup(createElement(BranchPreview, {
    branches, terms, excluded: new Set<string>(), onToggle: noop, confirmPartial: false, onConfirmPartial: noop, onAcceptSuggestion: noop,
  }))
  const typo: TermInterpretation = { term: 'resturang', status: 'typo', codes: [], suggestions: ['restaurang'], note: 'Menade du: restaurang?' }

  // Bara ett stavfel: ingen orange feltext, en neutral fråga och en primärknapp
  const only = render([], [typo])
  assert.match(only, /Menade du restaurang\?/)
  assert.match(only, /<button[^>]*bg-slate-900[^>]*>Använd restaurang<\/button>/)
  assert.doesNotMatch(only, /Ingen bransch i SCB:s register matchar/)
  assert.doesNotMatch(only, /Det här ingår inte i sökningen/)
  assert.doesNotMatch(only, /amber/)

  // Flera förslag: ett val per förslag, inget förvalt
  const two = render([], [{ ...typo, term: 'mälare', suggestions: ['mäklare', 'målare'] }])
  assert.match(two, /Menade du mäklare eller målare\?/)
  assert.match(two, />Använd mäklare<\/button>/)
  assert.match(two, />Använd målare<\/button>/)

  // Inga förslag: befintliga felmeddelanden
  const none = render([], [{ term: 'xyzabc', status: 'unmatched', codes: [], note: 'Kunde inte kopplas till någon bransch i SCB:s register.' }])
  assert.match(none, /Ingen bransch i SCB:s register matchar/)
  assert.match(none, /Det här ingår inte i sökningen/)
  assert.doesNotMatch(none, /Använd/)

  // Flera branscher med ett stavfel: de matchade branscherna visas, förslaget separat, och sökningen kräver
  // fortfarande ett aktivt val (förslaget används aldrig automatiskt)
  const mixed = render([{ kod: '10710', namn: 'Bagerier' }], [{ term: 'bageri', status: 'matched', codes: ['10710'] }, typo])
  assert.match(mixed, /Bagerier/)
  assert.match(mixed, /Menade du restaurang\?/)
  assert.match(mixed, /Sök ändå, bara på de valda branscherna/)
  assert.doesNotMatch(mixed, /Det här ingår inte i sökningen/)

  // Knappen byter sökordet i branschfältet
  assert.match(page, /onAcceptSuggestion=\{\(term, suggestion\) => setFormData\(prev => \(\{ \.\.\.prev, leadIndustry: replaceTerm\(branchTerms, term, suggestion\) \}\)\)\}/)
})
