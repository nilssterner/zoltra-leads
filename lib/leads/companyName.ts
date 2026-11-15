// Företagsnamnet på ett lead. SCB:s arbetsställebenämning (ben) kan vara bara orten ("FALKÖPING"); då används
// det juridiska namnet i stället. Finns inget tillförlitligt namn visas reservtexten, som aldrig skickas till AI:n
// som företagsnamn.

export const MISSING_COMPANY_NAME = 'Företagsnamn saknas'

const normalizeName = (s: string) => s.normalize('NFC').toLocaleLowerCase('sv-SE').replace(/\s+/g, ' ').trim()

// Äldre sökhistorik och sparade leads kan ha den tidigare reservtexten
const MISSING_NAMES = new Set([MISSING_COMPANY_NAME, 'Namn saknas i registret'].map(normalizeName))

/** Är namnet exakt en av orterna (postort eller kommun)? "FALKÖPING" ja, "Falköpings Pizzeria" nej. */
export function isPlaceOnlyName(name: string, places: (string | null | undefined)[]): boolean {
  const n = normalizeName(name)
  return Boolean(n) && places.some(p => p && normalizeName(p).replace(/ kommun$/, '') === n)
}

/** Saknas ett användbart företagsnamn (tomt eller reservtexten)? */
export function isMissingCompanyName(name: string | null | undefined): boolean {
  return !name?.trim() || MISSING_NAMES.has(normalizeName(name))
}
