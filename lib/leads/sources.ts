// Datakällor för leads: ursprung, licensstatus och tillåten användning per källa.
// Lagring (sparade leads), export och AI-bearbetning kontrolleras mot policyn på servern.
//
// OBS: Inga juridiska antaganden. Flaggorna speglar NUVARANDE beteende och är ett beslut,
// inte en bekräftad rättighet. Licensstatus 'overifierad' betyder att villkoren inte är granskade.
// 'muntligt_godkand' betyder att ägaren uppger ett muntligt godkännande från källan – inte ett skriftligt,
// oberoende verifierat tillstånd. Det räknas aldrig som 'bekräftad'.
// Se docs/places-arkitektur.md och docs/scb-integration.md innan någon flagga ändras.

export type LeadSourceId = 'google_places' | 'scb'
export type LicenseStatus = 'overifierad' | 'muntligt_godkand' | 'bekräftad' | 'begränsad'

export interface SourcePolicy {
  id: LeadSourceId
  label: string
  /** Text som visas med sökresultaten */
  attribution: string
  /** Hur sökresultaten är sorterade (visas ovanför listan) */
  sortLabel: string
  licenseStatus: LicenseStatus
  /** Vad licensstatusen bygger på (intern dokumentation, visas inte för användare) */
  licenseNote?: string
  /** Får uppgifterna sparas i användarens leads? */
  store: boolean
  /** Får sparade uppgifter ingå i dataexporten? */
  export: boolean
  /** Får uppgifterna skickas till extern AI (rankning och mejlförslag)? */
  ai: boolean
  termsUrl: string
}

/** Källhänvisning enligt SCB:s användarvillkor (nyttjanderätt: källa och egen bearbetning ska anges) */
export const SCB_ATTRIBUTION = 'Källa: SCB:s allmänna företagsregister. Egen bearbetning av Zoltra.'
/** SCB:s villkor: vid vidarespridning ska användaren informeras om reklamspärrar */
export const SCB_ADVERTISING_BLOCK_NOTICE = 'Reklamspärrar kan ha registrerats hos SCB efter att uppgifterna hämtades. '
  + 'Kontrollera och respektera dem innan du kontaktar företaget för marknadsföring.'

/** Källhänvisning för en sparad rad i exporten och vyerna – bara för SCB (Google Places-flödet är oförändrat). */
export function scbAttribution(source: unknown): string | undefined {
  return source === 'scb' ? SCB_ATTRIBUTION : undefined
}

export const SOURCE_POLICIES: Record<LeadSourceId, SourcePolicy> = {
  google_places: {
    id: 'google_places',
    label: 'Google Places',
    attribution: 'Företagsuppgifter från Google Maps',
    sortLabel: 'Sorterade efter relevans',
    licenseStatus: 'overifierad',
    store: true, // nuvarande beteende – hög risk enligt docs/places-arkitektur.md
    export: true,
    ai: true,
    termsUrl: 'https://developers.google.com/maps/documentation/places/web-service/policies',
  },
  scb: {
    id: 'scb',
    label: 'SCB:s allmänna företagsregister',
    // SCB:s användarvillkor: källa ska anges, och vid bearbetning att egen bearbetning har gjorts
    attribution: SCB_ATTRIBUTION,
    // Speglar sorteringen i searchScbWorkplaces: sökkommunen och närmaste grannkommuner först, sedan storleksgrupp
    sortLabel: 'Sorterade efter närmaste kommun, sedan 1–49 anställda, 50+, 0 anställda och okänd storlek',
    licenseStatus: 'muntligt_godkand',
    licenseNote: 'Ägaren uppger (2026-11-05) muntligt godkännande från SCB för kommersiell SaaS-användning, visning för betalande kunder, '
      + 'lagring i 30 dagar, sparade leads, export och B2B-prospektering. Inte skriftligt bekräftat och inte oberoende verifierat. '
      + 'Användarvillkoren i SCB:s registreringsportal är inte citerade – se docs/scb-integration.md.',
    store: true,
    // Export av registeruppgifter är inte godkänd av SCB (bara visning och lagring i högst 30 dagar). Kundens egna
    // uppgifter om SCB-leads (status, anteckningar, uppföljning) exporteras ändå (lib/account.ts).
    export: false,
    // Inga SCB-uppgifter till extern AI (SCB:s villkor om överföring utanför EU/EES) – se app/api/generate-email/route.ts
    ai: false,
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

/**
 * Primär källa för leadsökning (endast server): ZOLTRA_LEAD_SOURCE=scb eller google_places.
 * Saknas värdet eller är det ogiltigt returneras null – ingen källa väljs automatiskt.
 */
export function activeLeadSource(): LeadSourceId | null {
  const value = process.env.ZOLTRA_LEAD_SOURCE?.trim()
  // Production: bara SCB vid lansering (Google Places-villkoren är inte klarlagda, docs/places-arkitektur.md)
  if (process.env.VERCEL_ENV === 'production' && value !== 'scb') return null
  return isLeadSourceId(value) ? value : null
}

/** Besked till användaren när leadkällan inte är konfigurerad (ingen intern information). */
export const LEAD_SOURCE_NOT_CONFIGURED = 'Leadsökningen är inte konfigurerad just nu. Inga krediter har dragits. Försök igen senare eller kontakta oss.'

export function logLeadSourceNotConfigured() {
  console.error('[zoltra] ZOLTRA_LEAD_SOURCE saknas eller är ogiltig i denna driftsättning (tillåtet: scb, google_places)')
}
