import launchGate from '@/lib/launch-gate.json'

// Miljöerna för GDPR etapp 2 (docs/gdpr-invandningar.md): varje miljö har en egen Neon-identitet, ett eget privat
// Blob-lager och en egen spärrnyckel. Används av byggkontrollen (tests/suppression-preview.check.ts) och av
// spärrkontrollen vid körning (lib/leads/suppression.ts), så att en miljö aldrig godtar en annan miljös databas,
// lager eller nyckel. Lager-id och nyckelns fingeravtryck (de 8 första tecknen av suppressionKeyId, som byggloggen
// visar) är inga hemligheter. Saknas ett värde (null) stoppas miljön (fail closed).
//
// Production är avstängd tills lib/launch-gate.json ändras i en separat, granskad commit (se docs/production-lansering.md).

export const PRODUCTION_ENABLED = launchGate.productionEnabled === true
/** SCB-omkontrollen (/api/cron/scb-recheck) i Production – separat brytare */
export const SCB_RECHECK_IN_PRODUCTION = launchGate.scbRecheckInProduction === true

/** Production-endpointen: avvisas av Preview-kontrollen redan före anslutningen */
export const PRODUCTION_ENDPOINT = 'ep-proud-feather-b9f7me80'

export interface SuppressionTarget {
  name: 'preview' | 'production'
  /** Databasidentiteten som servern rapporterar (lib/leads/suppression.ts, databaseIdentity) */
  identity: string
  /** Git-grenen som får byggas för miljön */
  gitRef: string
  /** Miljöns privata Blob-lager för ankaret; null = inte skapat ännu */
  blobStoreId: string | null
  /** Spärrnyckelns fingeravtryck (8 tecken); null = inte fastställt (Preview: kontrolleras då inte) */
  keyIdPrefix: string | null
}

export const SUPPRESSION_TARGETS: Record<'preview' | 'production', SuppressionTarget> = {
  preview: {
    name: 'preview', identity: 'neon:noisy-bar-83666831/br-broad-lake-b9847l48/neondb', gitRef: 'stripe-preview',
    blobStoreId: 'store_AipKWjCJ4Q8vvnX8', keyIdPrefix: 'bb67b7f3',
  },
  production: {
    name: 'production', identity: 'neon:noisy-bar-83666831/br-bitter-cake-b91gx9ub/neondb', gitRef: 'main',
    // Privat lager i Frankfurt, kopplat endast till Production. Nyckelns fingeravtryck fylls i när det visats i
    // Production-byggets logg (bygget stoppas med key_unpinned tills dess).
    blobStoreId: 'store_JhdeCRc5kjQiFWBQ', keyIdPrefix: null,
  },
}

/** Miljön som en körning på Vercel tillhör, eller null utanför Vercel (lokalt, tester) och för okända miljöer */
export function runtimeTarget(env: Record<string, string | undefined> = process.env): SuppressionTarget | null {
  if (!env.VERCEL) return null
  if (env.VERCEL_ENV === 'production') return SUPPRESSION_TARGETS.production
  if (env.VERCEL_ENV === 'preview') return SUPPRESSION_TARGETS.preview
  return null
}
