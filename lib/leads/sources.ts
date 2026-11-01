// Datakällor för leads: ursprung, licensstatus och tillåten användning per källa.
// Lagring (sparade leads), export och AI-bearbetning kontrolleras mot policyn på servern.
//
// OBS: Inga juridiska antaganden. Flaggorna speglar NUVARANDE beteende och är ett beslut,
// inte en bekräftad rättighet. Licensstatus 'overifierad' betyder att villkoren inte är granskade.
// Se docs/places-arkitektur.md och docs/scb-integration.md innan någon flagga ändras.

export type LeadSourceId = 'google_places' | 'scb'
export type LicenseStatus = 'overifierad' | 'bekräftad' | 'begränsad'

export interface SourcePolicy {
  id: LeadSourceId
  label: string
  /** Text som visas med sökresultaten */
  attribution: string
  licenseStatus: LicenseStatus
  /** Får uppgifterna sparas i användarens leads? */
  store: boolean
  /** Får sparade uppgifter ingå i dataexporten? */
  export: boolean
  /** Får uppgifterna skickas till extern AI (rankning och mejlförslag)? */
  ai: boolean
  termsUrl: string
}

export const SOURCE_POLICIES: Record<LeadSourceId, SourcePolicy> = {
  google_places: {
    id: 'google_places',
    label: 'Google Places',
    attribution: 'Företagsuppgifter från Google Maps',
    licenseStatus: 'overifierad',
    store: true, // nuvarande beteende – hög risk enligt docs/places-arkitektur.md
    export: true,
    ai: true,
    termsUrl: 'https://developers.google.com/maps/documentation/places/web-service/policies',
  },
  scb: {
    id: 'scb',
    label: 'SCB:s allmänna företagsregister',
    attribution: 'Företagsuppgifter från SCB:s allmänna företagsregister',
    licenseStatus: 'overifierad',
    store: true, // användarvillkoren är inte granskade – se docs/scb-integration.md
    export: true,
    ai: true,
    termsUrl: 'https://www.scb.se/vara-tjanster/bestall-data-och-statistik/foretagsregistret/avgiftsfria-uppgifter-i-foretagsregistret/',
  },
}

export function isLeadSourceId(value: unknown): value is LeadSourceId {
  return value === 'google_places' || value === 'scb'
}

/** Policy för en källa. Okänd eller saknad källa (äldre sparade leads) räknas som Google Places. */
export function sourcePolicy(id: unknown): SourcePolicy {
  return SOURCE_POLICIES[isLeadSourceId(id) ? id : 'google_places']
}

/** Primär källa för leadsökning (endast server). Standard: Google Places som i dag. */
export function activeLeadSource(): LeadSourceId {
  return process.env.ZOLTRA_LEAD_SOURCE === 'scb' ? 'scb' : 'google_places'
}
