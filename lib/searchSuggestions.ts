// Härleder sökbranscher från företagsprofilens målgrupp ("Vilka kunder vill du nå?") utan AI-anrop.
// Används som förslag i formuläret och som reserv på servern när användaren inte angett branscher.

const MAX_TERMS = 5

export function suggestIndustries(targetAudience: string | undefined): string {
  const terms = (targetAudience ?? '')
    .replace(/^\s*(t\.ex\.|till exempel|främst|framför allt)\s*/i, '')
    .split(/,|;|\/|&|\n| och | eller | samt /i)
    .map(t => t.trim().replace(/[.…!?]+$/, '').trim())
    .filter(t => t.length > 1)
  // Dubbletter tas bort; användarens första stavning behålls
  const unique = terms.filter((t, i) => terms.findIndex(o => o.toLowerCase() === t.toLowerCase()) === i)
  return unique.slice(0, MAX_TERMS).join(', ')
}

// Orter skrivs som fri text i företagsprofilen ("Falköping och Kungälv"); en leadsökning gäller en kommun.
const PLACE_SEPARATOR = /,|;|\/|&|\n| och | eller | samt /i
const places = (text: string | undefined) => (text ?? '').split(PLACE_SEPARATOR).map(t => t.trim()).filter(Boolean)

/** Första orten i en fri text: "Falköping och Kungälv" → "Falköping" */
export function firstPlace(text: string | undefined): string {
  return places(text)[0] ?? ''
}

/** Anger texten flera orter? ("Falköping och Kungälv", "Falköping, Kungälv") */
export function hasMultiplePlaces(text: string | undefined): boolean {
  return places(text).length > 1
}

export const MULTIPLE_CITIES_ERROR = 'En leadsökning gäller en kommun i taget. Ange en kommun, t.ex. "Falköping", och sök på nästa kommun separat.'
