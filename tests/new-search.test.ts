import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { PROJECT_ROOT } from './helpers'
import { newSearchForm, defaultExcludedSni, DEFAULT_SEARCH_RADIUS_KM } from '@/lib/newSearch'
import type { FormData } from '@/lib/types'

// "Ny sökning" i steg 2: profilen behålls, sökningen och det valda leadet återställs, inget raderas,
// inga krediter och inga anrop. Sena svar från en tidigare sökning visas inte.

const FILLED: FormData = {
  companyName: 'Johanssons Redovisning AB', companyDescription: 'Bokföring och lön', productService: 'Lönehantering',
  targetAudience: 'Byggföretag, elektriker', companyCity: 'Borås',
  searchCity: 'Göteborg', leadIndustry: 'bageri', leadCriteria: 'minst 10 anställda', searchRadiusKm: 100,
  prospectName: 'Thomas Claesson Bygg AB', prospectEmail: 'info@example.se', prospectWebsite: 'example.se',
  prospectIndustry: 'Byggande av bostadshus', prospectProblem: 'Växer snabbt',
  tone: 'Säljande', length: 'Långt', language: 'Engelska', cta: 'Telefonsamtal',
}

const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
const between = (from: string, to: string) => page.slice(page.indexOf(from), page.indexOf(to, page.indexOf(from)))

test('ny sökning: företagsprofil och mejlinställningar behålls, sökning och valt lead återställs till profilens förslag', () => {
  const next = newSearchForm(FILLED)
  for (const key of ['companyName', 'companyDescription', 'productService', 'targetAudience', 'companyCity', 'tone', 'length', 'language', 'cta'] as const) {
    assert.equal(next[key], FILLED[key], key)
  }
  assert.equal(next.searchCity, 'Borås', 'ort från profilen')
  assert.equal(next.leadIndustry, 'Byggföretag, elektriker', 'branscher från profilens målgrupp')
  assert.equal(next.leadCriteria, '')
  assert.equal(next.searchRadiusKm, DEFAULT_SEARCH_RADIUS_KM)
  for (const key of ['prospectName', 'prospectEmail', 'prospectWebsite', 'prospectIndustry', 'prospectProblem'] as const) {
    assert.equal(next[key], '', key)
  }
  assert.equal(FILLED.searchCity, 'Göteborg', 'indata ändras inte')
  // Tom profil: tomma förslag
  assert.equal(newSearchForm({ ...FILLED, companyCity: '', targetAudience: '' }).searchCity, '')
})

test('ny sökning: föreslagna SNI-val återställs till förvalen (fritextförslag inte förvalda)', () => {
  assert.deepEqual([...defaultExcludedSni([{ kod: '41200' }, { kod: '43210', optional: true }])], ['43210'])
  assert.equal(defaultExcludedSni(null).size, 0)
})

test('ny sökning i sidan: tömmer resultat, varningar och valt lead, går till steg 2 och raderar eller debiterar inget', () => {
  const handler = between('const handleNewSearch', 'const handleSelectLead')
  assert.match(handler, /setFormData\(prev => newSearchForm\(prev\)\)/)
  for (const call of ['setLeadResults([])', 'setLeadSummary(null)', 'setCurrentSearchId(null)', 'setSelectedLeadId(null)', 'setResult(null)',
    'setError(null)', 'setConfirmPartial(false)', 'setIndustryEdited(false)', 'setExcludedSni(defaultExcludedSni(branchPreview))', "setActiveTab('leads')"]) {
    assert.ok(handler.includes(call), call)
  }
  // Pågående sökningar och kontaktuppslag avbryts; en pågående betald sökning kan inte överges
  assert.match(handler, /if \(loading\) return/)
  assert.match(handler, /searchRun\.current\+\+/)
  assert.match(handler, /contactRun\.current\+\+/)
  // Inget anrop: ingen radering, inga krediter, ingen historik eller pipeline rörs
  assert.doesNotMatch(handler, /fetch\(|setHistory\(|setSearchHistory|setSavedLeadIds|setQuota|clearHistory|deleteSavedSearch/)
  // Knappen: synlig i steg 2, inaktiv under sökning; steg 1 nås med en länk
  assert.match(page, /onClick=\{handleNewSearch\}\s+disabled=\{loading\}/)
  assert.match(page, />\s*Ny sökning\s*</)
  assert.match(page, /onClick=\{\(\) => setActiveTab\('company'\)\}[^>]*>Ändra företagsprofil</)
})

test('ett sent svar från en tidigare sökning visas inte efter "Ny sökning"', () => {
  const find = between('const handleFindLeads', 'const handleNewSearch')
  assert.match(find, /const run = \+\+searchRun\.current/)
  assert.ok(find.indexOf('if (run !== searchRun.current) return') < find.indexOf('setLeadResults(hasLeads'), 'kontrollen före resultaten')
  const open = between('const handleOpenSearch', 'const handleDeleteSearch')
  assert.ok(open.indexOf('if (run !== searchRun.current) return') < open.indexOf('setLeadResults('), 'öppnad sökning')
  const preview = between('// Förhandsvisa SCB-branscher', 'const loadSearchHistory')
  assert.ok(preview.indexOf('if (cancelled) return') < preview.indexOf('setBranchPreview(branches)'), 'branschförhandsvisning')
  assert.match(preview, /return \(\) => \{ cancelled = true; clearTimeout\(timer\) \}/)
})
