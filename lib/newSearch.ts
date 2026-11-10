import { FormData } from './types'
import { suggestIndustries } from './searchSuggestions'

export const DEFAULT_SEARCH_RADIUS_KM = 25

/**
 * Formuläret vid "Ny sökning": företagsprofilen (steg 1) och mejlinställningarna behålls. Sökningen och det
 * valda leadet återställs till samma förslag som när steg 2 öppnas första gången (ort och branscher från profilen).
 * Inget raderas på kontot – historik, sparade leads och pipeline ligger kvar.
 */
export function newSearchForm(form: FormData): FormData {
  return {
    ...form,
    searchCity: form.companyCity.trim(),
    leadIndustry: suggestIndustries(form.targetAudience),
    leadCriteria: '',
    searchRadiusKm: DEFAULT_SEARCH_RADIUS_KM,
    prospectName: '', prospectEmail: '', prospectWebsite: '', prospectIndustry: '', prospectProblem: '',
  }
}

/** Förvalda bortval bland de föreslagna SNI-branscherna: fritextförslag är inte förvalda. */
export function defaultExcludedSni(branches: { kod: string; optional?: boolean }[] | null): Set<string> {
  return new Set(branches?.filter(b => b.optional).map(b => b.kod))
}
