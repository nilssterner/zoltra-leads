export const TONES = ['Professionell', 'Personlig', 'Avslappnad', 'Säljande'] as const
export const LENGTHS = ['Kort', 'Medel', 'Långt'] as const
export const LANGUAGES = ['Svenska', 'Engelska'] as const

export type Tone = typeof TONES[number]
export type Length = typeof LENGTHS[number]
export type Language = typeof LANGUAGES[number]

export interface EmailSettings {
  tone: Tone
  length: Length
  language: Language
}

export const DEFAULT_EMAIL_SETTINGS: EmailSettings = { tone: 'Professionell', length: 'Kort', language: 'Svenska' }

// Värden från äldre versioner (t.ex. sparad historik) mappas till de nya alternativen
const LEGACY_TONES: Record<string, Tone> = { 'Vänlig': 'Personlig', 'Direkt': 'Säljande', 'Premium': 'Professionell', 'Lokal': 'Personlig' }
const LEGACY_LENGTHS: Record<string, Length> = { 'Medium': 'Medel' }

/** Godtar bara kända värden; allt annat ersätts med standardvärdet. */
export function normalizeEmailSettings(value: { tone?: unknown; length?: unknown; language?: unknown }): EmailSettings {
  const pick = <T extends string>(v: unknown, allowed: readonly T[], legacy: Record<string, T>, fallback: T): T =>
    typeof v === 'string' ? ((allowed as readonly string[]).includes(v) ? v as T : legacy[v] ?? fallback) : fallback
  return {
    tone: pick(value.tone, TONES, LEGACY_TONES, DEFAULT_EMAIL_SETTINGS.tone),
    length: pick(value.length, LENGTHS, LEGACY_LENGTHS, DEFAULT_EMAIL_SETTINGS.length),
    language: pick(value.language, LANGUAGES, {}, DEFAULT_EMAIL_SETTINGS.language),
  }
}
export type CTA = 'Boka möte' | 'Svara på mejlet' | 'Besöka hemsida' | 'Telefonsamtal'

export interface FormData {
  // Your company (Om företaget) — everything needed to find and pitch the best lead
  companyName: string
  companyDescription: string
  productService: string
  targetAudience: string
  companyCity: string
  // Lead search (Hitta leads)
  searchCity: string
  leadIndustry: string
  leadCriteria: string
  searchRadiusKm: number
  // Recipient (Skapa mail) — only what's needed to write the email
  prospectName: string
  prospectEmail: string
  prospectWebsite: string
  prospectIndustry: string
  prospectProblem: string
  // Settings
  tone: Tone
  length: Length
  language: Language
  cta: CTA
}

/** Företagsprofilen från steg 1 som sparas per konto */
export interface CompanyProfile {
  companyName: string
  companyDescription: string
  targetAudience: string
  companyCity: string
}

export interface EmailResult {
  title: string
  /** Ämnesrad för just detta förslag (saknas i historik från äldre versioner) */
  subject: string
  body: string
}

export interface LeadResult {
  id: string
  name: string
  /** SCB: 'workplace' = arbetsställets benämning, 'legal' = juridiskt företagsnamn, 'missing' = inget tillförlitligt namn */
  nameSource?: 'workplace' | 'legal' | 'missing'
  address: string
  phone: string
  website: string
  email: string | null
  rating: number | null
  reviewCount: number | null
  googleMapsUrl: string
  source: string
  /** Datakällans id (lib/leads/sources.ts). Saknas för Google Places-resultat från äldre kod. */
  sourceId?: 'google_places' | 'scb'
  distanceKm: number | null
  /** Registrerad bransch (SNI) – verifierad uppgift från SCB, inte en AI-bedömning */
  industry?: string | null
  industryCode?: string | null
  /** Storleksklass (antal anställda) enligt SCB */
  sizeClass?: string | null
  /** SCB: kontaktuppgifter hämtas efter att resultatet visats */
  /** 'unavailable' = lämnas inte ut eller finns inte i registret, 'failed' = tillfälligt fel vid hämtningen,
   *  'not_loaded' = öppnad ur sökhistoriken utan att kontaktuppgifterna hämtades då,
   *  'forbidden' = behörigheten från sökningen saknas eller har gått ut (403) */
  contactStatus?: 'pending' | 'loaded' | 'unavailable' | 'failed' | 'not_loaded' | 'forbidden'
  /** Varför ingen webbplats visas (orsakskod från kontaktuppslaget) */
  websiteReason?: string
  /** 'blocked' = spärrad hos SCB, 'suppressed' = spärrad i Zoltra efter en invändning mot direktmarknadsföring */
  phoneStatus?: 'verified' | 'unconfirmed' | 'missing' | 'blocked' | 'suppressed' | 'unverified'
  emailStatus?: 'verified' | 'unconfirmed' | 'missing' | 'blocked' | 'suppressed' | 'unverified'
  websiteStatus?: 'verified' | 'unconfirmed'
  /** 'workplace' = gäller arbetsstället (SCB), 'company' = gäller företaget, t.ex. från webbplatsen (kan vara huvudkontor) */
  phoneScope?: 'workplace' | 'company'
  emailScope?: 'workplace' | 'company'
  /** Organisationsnummer (SCB) och antal arbetsställen för samma företag i sökområdet */
  orgNr?: string | null
  workplaceCount?: number | null
  /** Källa för respektive kontaktuppgift (SCB:s register eller företagets egen webbplats) */
  phoneSource?: 'scb' | 'website'
  emailSource?: 'scb' | 'website'
  websiteSource?: 'website'
  isBestMatch: boolean
  matchReason: string | null
}

export interface GenerateResponse {
  customerAnalysis: string
  /** Förslagens ämnesrader i samma ordning som emails (härleds på servern) */
  subjectLines: string[]
  emails: EmailResult[]
  linkedinMessage: string
  followUpEmail: string
}

export interface HistoryEntry {
  id: string
  timestamp: number
  formData: FormData
  result: GenerateResponse
  /** Valt och ev. redigerat förslag som användaren sparat */
  selected?: { index: number; subject: string; body: string } | null
}
