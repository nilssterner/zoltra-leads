// Planerna, krediterna och gränserna konfigureras här och ingen annanstans.
// pro_max visas som Premium. Betalplaner gäller bara med verifierad abonnemangsstatus (se lib/usage.ts).
export type PlanId = 'free' | 'start' | 'pro' | 'pro_max'

/** Kreditkostnad per operation. Kopiering, redigering och sparande är gratis. */
export const CREDIT_COSTS = {
  /** En leadsökning (upp till 5 Google Places-anrop + AI-rankning) */
  leadSearch: 10,
  /** Tre personliga mejlförslag i ett AI-anrop (även "3 nya förslag") */
  emailGeneration: 1,
} as const

export interface PlanLimits {
  /** Krediter per period (Free: en gång) */
  credits: number
  /** Högsta antal leadsökningar per period, oavsett kreditsaldo */
  leadSearches: number
  /** Utskick via kopplat mailkonto per period (funktionen är inte aktiverad) */
  sends: number
}

export interface Plan {
  id: PlanId
  name: string
  /** Pris per månad i kronor INKLUSIVE 25 % moms (det kunden betalar). Se lib/pricing.ts. */
  price: number
  /** Inaktiva planer behandlas som Free även om de står i databasen. Betalplaner aktiveras med Stripe. */
  enabled: boolean
  limits: PlanLimits
  /** Free: krediterna ges en gång och fylls inte på */
  isOneTime: boolean
  // Funktioner som inte är färdiga hålls avstängda för alla planer tills de är klara.
  /** Kan SKICKA mail via kopplat mailkonto. */
  canSendEmail: boolean
  /** Kan skapa och köra automatiska uppföljningssekvenser. */
  canAutoFollowUp: boolean
  /** Kan se och hantera leadpipeline. */
  canViewPipeline: boolean
  /** Kan se statistik (svarsfrekvens, mötesspårning). */
  canViewStats: boolean
  badge?: string
  features: string[]
}

// Pipeline och statistik är färdiga för alla planer. Utskick och uppföljning kräver Gmail/Outlook och är kommande.
const UNFINISHED_FEATURES = { canSendEmail: false, canAutoFollowUp: false, canViewPipeline: true, canViewStats: true }

const COST_FEATURES = [
  'En leadsökning = 10 krediter (upp till 20 företag)',
  '3 personliga mejlförslag = 1 kredit',
  'Kopiera, redigera och spara gratis',
  'Historik, sparade leads, pipeline och statistik',
]

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    enabled: true,
    limits: { credits: 30, leadSearches: 2, sends: 0 },
    isOneTime: true,
    ...UNFINISHED_FEATURES,
    features: [
      '30 krediter (engångskrediter)',
      'Högst 2 leadsökningar',
      ...COST_FEATURES,
      'Krediterna fylls inte på',
    ],
  },
  // Visas inte i gränssnittet och kan inte aktiveras. Behålls för databasens planvärden.
  start: {
    id: 'start',
    name: 'Start',
    price: 0,
    enabled: false,
    limits: { credits: 0, leadSearches: 0, sends: 0 },
    isOneTime: false,
    ...UNFINISHED_FEATURES,
    features: [],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    price: 899,
    enabled: false,
    limits: { credits: 1300, leadSearches: 100, sends: 250 },
    isOneTime: false,
    ...UNFINISHED_FEATURES,
    badge: 'Populärast',
    features: [
      '1 300 krediter / mån',
      'Högst 100 leadsökningar / mån',
      ...COST_FEATURES,
      'Nya krediter varje betald period (ingen överföring)',
      'Personlig licens för en användare',
    ],
  },
  pro_max: {
    id: 'pro_max',
    name: 'Premium',
    price: 1499,
    enabled: false,
    limits: { credits: 3000, leadSearches: 200, sends: 2000 },
    isOneTime: false,
    ...UNFINISHED_FEATURES,
    features: [
      '3 000 krediter / mån',
      'Högst 200 leadsökningar / mån',
      ...COST_FEATURES,
      'Nya krediter varje betald period (ingen överföring)',
      'Personlig licens för en användare',
    ],
  },
}

export const DEFAULT_PLAN_ID: PlanId = 'free'
