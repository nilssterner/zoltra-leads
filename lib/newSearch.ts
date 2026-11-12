import { FormData } from './types'
import type { TermInterpretation } from './leads/scb'
import { firstPlace, hasMultiplePlaces, MULTIPLE_CITIES_ERROR } from './searchSuggestions'

export const DEFAULT_SEARCH_RADIUS_KM = 25

/**
 * Formuläret vid "Ny sökning": företagsprofilen (steg 1) och mejlinställningarna behålls. Sökningen och det valda
 * leadet töms helt – ort och branscher fylls inte i igen från profilen (det görs bara vid vanlig navigering till steg 2).
 * Inget raderas på kontot – historik, sparade leads och pipeline ligger kvar.
 */
export function newSearchForm(form: FormData): FormData {
  return {
    ...form,
    searchCity: '',
    leadIndustry: '',
    leadCriteria: '',
    searchRadiusKm: DEFAULT_SEARCH_RADIUS_KM,
    prospectName: '', prospectEmail: '', prospectWebsite: '', prospectIndustry: '', prospectProblem: '',
  }
}

/** Förvalda bortval bland de föreslagna SNI-branscherna: fritextförslag är inte förvalda. */
export function defaultExcludedSni(branches: { kod: string; optional?: boolean }[] | null): Set<string> {
  return new Set(branches?.filter(b => b.optional).map(b => b.kod))
}

/**
 * Sökorden till SCB-förhandsvisningen. Efter "Ny sökning" (cleared) används bara det användaren skrivit,
 * inte profilens målgrupp – annars skulle de gamla branscherna visas igen i ett tomt formulär.
 */
export function branchPreviewQuery(form: Pick<FormData, 'leadIndustry' | 'targetAudience'>, cleared: boolean): { q: string; audience: string } {
  return { q: form.leadIndustry.trim(), audience: cleared ? '' : form.targetAudience.trim() }
}

/**
 * Felmeddelande om sökningen saknar bransch eller ort. Efter "Ny sökning" används inte profilens målgrupp som reserv.
 * SCB-sökningen (scb) gäller en kommun, så flera orter i sökfältet stoppas före anropet.
 */
export function missingSearchInput(form: Pick<FormData, 'leadIndustry' | 'targetAudience' | 'searchCity'>, cleared: boolean, scb = false): string | null {
  if (!form.leadIndustry.trim() && (cleared || !form.targetAudience.trim())) {
    return cleared ? 'Ange vilka branscher du vill söka efter.' : 'Ange vilka kunder du vill nå eller vilka branscher du vill söka efter.'
  }
  if (!form.searchCity.trim()) return 'Ange i vilken stad du vill hitta kunder.'
  if (scb && hasMultiplePlaces(form.searchCity)) return MULTIPLE_CITIES_ERROR
  return null
}

/** Sökorten till steg 2: en egen sökort behålls, annars föreslås den första orten i företagsprofilen. */
export function suggestedSearchCity(searchCity: string, companyCity: string): string {
  return searchCity.trim() ? searchCity : firstPlace(companyCity)
}

/** Sökorden med ett bekräftat stavningsförslag, i samma ordning och form som branschfältet tar emot */
export function replaceTerm(terms: Pick<TermInterpretation, 'term'>[], term: string, suggestion: string): string {
  return terms.map(t => (t.term === term ? suggestion : t.term)).join(', ')
}
