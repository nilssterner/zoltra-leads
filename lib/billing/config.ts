import Stripe from 'stripe'
import { PLANS, type PlanId } from '@/lib/plans'

// Stripe-konfiguration (endast server). Nycklar läses från miljön och skickas aldrig till klienten.
//   STRIPE_SECRET_KEY        sk_test_… eller begränsad rk_test_… (lokalt, test och Preview – aldrig i Vercel Production);
//                            sk_live_…/rk_live_… bara i Vercel Production med ZOLTRA_STRIPE_LIVE=1 (liveModeAllowed)
//   STRIPE_WEBHOOK_SECRET    whsec_…
//   STRIPE_PRICE_PRO         price_… för Pro (899 kr/mån exkl. moms, tax_behavior exclusive); äldre pris-id efter komma
//   STRIPE_PRICE_PREMIUM     price_… för Premium (1 499 kr/mån exkl. moms, tax_behavior exclusive)
//   STRIPE_TAX_RATE_SE       txr_… fast svensk moms 25 % (exklusive, land SE) som läggs på abonnemanget
//   STRIPE_AUTOMATIC_TAX     får INTE vara satt: momsen läggs bara på en gång, med den fasta momssatsen
//   ZOLTRA_STRIPE_LIVE=1     krävs för att en live-nyckel ska användas, och bara i Vercel Production (VERCEL_ENV)
//   ZOLTRA_STRIPE_LIVE_ALLOWLIST  pilotfas i liveläge: kommaseparerade användar-id som får köpa och få betalplan
//   STRIPE_INTRO_COUPON      används inte längre (introduktionserbjudandet har upphört); nya köp får aldrig rabatt

export type PaidPlanId = Extract<PlanId, 'pro' | 'pro_max'>

const PRICE_ENV: Record<PaidPlanId, string> = { pro: 'STRIPE_PRICE_PRO', pro_max: 'STRIPE_PRICE_PREMIUM' }

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return value === 'pro' || value === 'pro_max'
}

// Hemliga (sk_) och begränsade (rk_) nycklar behandlas lika: läget avgörs av _test_/_live_. Andra prefix (t.ex.
// publicerbara pk_ eller okända) används aldrig.
const TEST_KEY = /^(sk|rk)_test_/
const LIVE_KEY = /^(sk|rk)_live_/

/** Vercel Production (oavsett ZOLTRA_STRIPE_LIVE): här används aldrig testnycklar eller testhändelser. */
export function productionDeployment(): boolean {
  return process.env.VERCEL_ENV === 'production'
}

/**
 * Nyckel om den får användas: testnycklar (sk_test_/rk_test_) utom i Vercel Production, live-nycklar
 * (sk_live_/rk_live_) bara när liveModeAllowed(). Enda stället där nyckeln väljs – alla Stripe-anrop går via getStripe().
 */
function secretKey(): string | null {
  const key = process.env.STRIPE_SECRET_KEY ?? ''
  if (TEST_KEY.test(key)) return productionDeployment() ? null : key
  if (LIVE_KEY.test(key) && liveModeAllowed()) return key
  return null
}

export function stripeConfigured(): boolean {
  return Boolean(secretKey() && process.env.STRIPE_WEBHOOK_SECRET)
}

/** Alla pris-id för planen. Miljövariabeln kan vara en kommaseparerad lista: första är aktuellt pris,
 *  övriga är äldre priser som befintliga abonnemang kan ha kvar efter ett prisbyte. */
function priceIdsFor(planId: PaidPlanId): string[] {
  return (process.env[PRICE_ENV[planId]] ?? '').split(',').map(s => s.trim()).filter(Boolean)
}

/** Aktuellt pris för nya köp. */
export function priceIdFor(planId: PaidPlanId): string | null {
  return priceIdsFor(planId)[0] ?? null
}

export function planForPrice(priceId: string | null | undefined): PaidPlanId | null {
  if (!priceId) return null
  return (Object.keys(PRICE_ENV) as PaidPlanId[]).find(p => priceIdsFor(p).includes(priceId)) ?? null
}

/** Den fasta svenska momssatsen (Tax Rate) för abonnemangen, eller null */
export function taxRateId(): string | null {
  return process.env.STRIPE_TAX_RATE_SE?.trim() || null
}

/**
 * Kan planen köpas nu? Kräver Stripe-nycklar, webhookhemlighet, ett pris för planen och den svenska momssatsen.
 * Stripe Tax (STRIPE_AUTOMATIC_TAX) får inte vara aktiverat samtidigt – då skulle momsen kunna läggas på två gånger.
 */
export function paidPlanAvailable(planId: PlanId): boolean {
  return isPaidPlanId(planId) && stripeConfigured() && Boolean(priceIdFor(planId)) && Boolean(taxRateId())
    && process.env.STRIPE_AUTOMATIC_TAX !== '1'
}

/**
 * Kontrollerar att Stripe-priset motsvarar Zoltras prislista (plans.ts anger pris EXKLUSIVE moms): SEK, månadsvis,
 * aktivt, tax_behavior exclusive och samma belopp (899 / 1 499 kr). Momsen läggs på av den svenska momssatsen.
 * Ett pris inklusive moms avvisas, så att momsen aldrig räknas två gånger. Beskrivning av avvikelsen, eller null.
 */
export function priceMismatch(planId: PaidPlanId, price: Stripe.Price): string | null {
  const exclOre = Math.round(PLANS[planId].price * 100)
  if (!price.active) return 'priset är inaktivt'
  if (price.currency !== 'sek') return 'valutan är inte SEK'
  if (price.type !== 'recurring' || price.recurring?.interval !== 'month' || price.recurring.interval_count !== 1) return 'priset är inte månadsvis'
  if (price.tax_behavior !== 'exclusive') return 'priset är inte exklusive moms (tax_behavior exclusive)'
  if (price.unit_amount !== exclOre) return `beloppet stämmer inte (förväntat ${exclOre} öre exklusive moms)`
  return null
}

/** Kontrollerar den svenska momssatsen: aktiv, 25 %, exklusive och land SE. Beskrivning av avvikelsen, eller null. */
export function taxRateMismatch(rate: Stripe.TaxRate): string | null {
  if (!rate.active) return 'momssatsen är inaktiv'
  if (rate.percentage !== VAT_PERCENT) return `momssatsen är inte ${VAT_PERCENT} %`
  if (rate.inclusive) return 'momssatsen är inklusive (ska vara exklusive)'
  if (rate.country !== 'SE') return 'momssatsen gäller inte Sverige'
  return null
}

const VAT_PERCENT = 25
const verifiedTaxRates = new Map<string, number>()

/** Hämtar och kontrollerar momssatsen i Stripe (cachas 10 minuter). Kastar PriceMismatchError vid avvikelse. */
export async function assertTaxRate(stripe: Stripe, rateId: string): Promise<void> {
  const cachedAt = verifiedTaxRates.get(rateId)
  if (cachedAt && Date.now() - cachedAt < 10 * 60 * 1000) return
  const problem = taxRateMismatch(await stripe.taxRates.retrieve(rateId))
  if (problem) throw new PriceMismatchError(`Stripes momssats: ${problem}`)
  verifiedTaxRates.set(rateId, Date.now())
}

const verifiedPrices = new Map<string, number>()

/** Hämtar och kontrollerar priset i Stripe (cachas 10 minuter). Kastar fel vid avvikelse. */
export async function assertPriceMatches(stripe: Stripe, planId: PaidPlanId, priceId: string): Promise<void> {
  const cachedAt = verifiedPrices.get(priceId)
  if (cachedAt && Date.now() - cachedAt < 10 * 60 * 1000) return
  const problem = priceMismatch(planId, await stripe.prices.retrieve(priceId))
  if (problem) throw new PriceMismatchError(`Stripe-priset för ${PLANS[planId].name}: ${problem}`)
  verifiedPrices.set(priceId, Date.now())
}

export class PriceMismatchError extends Error {}

/** Teknisk logg för Stripe-fel utan nycklar eller kortuppgifter (typ, kod, meddelande och request-id). */
export function logStripeError(context: string, err: unknown): void {
  const e = err as { type?: string; code?: string; message?: string; requestId?: string; statusCode?: number }
  console.error(`[zoltra] ${context}:`, { type: e?.type, code: e?.code, status: e?.statusCode, requestId: e?.requestId, message: e?.message })
}

/**
 * Är liveläge tillåtet (live-nyckel och livehändelser)? Bara i Vercel Production med ZOLTRA_STRIPE_LIVE=1.
 * NODE_ENV är 'production' även i Vercel Preview, därför krävs VERCEL_ENV=production: Preview avvisar alltid liveläge.
 */
/**
 * Får en Stripe-händelse i detta läge tillämpas (webhook och synkronisering)? Livehändelser bara när liveModeAllowed(),
 * testhändelser aldrig i Vercel Production – även om webhookhemligheten skulle höra till en testdestination.
 */
export function eventModeAllowed(livemode: boolean): boolean {
  return livemode ? liveModeAllowed() : !productionDeployment()
}

export function liveModeAllowed(): boolean {
  return process.env.NODE_ENV === 'production' && process.env.VERCEL_ENV === 'production' && process.env.ZOLTRA_STRIPE_LIVE === '1'
}

/**
 * Pilotfasen för Stripe Live: i liveläge får bara användare i ZOLTRA_STRIPE_LIVE_ALLOWLIST starta Checkout, byta plan
 * och få betalplanens förmåner. Saknas listan får ingen. Utanför liveläge (lokalt, test, Preview) påverkas inget.
 */
export function stripeUserAllowed(userId: string | null | undefined): boolean {
  if (!liveModeAllowed()) return true
  const ids = (process.env.ZOLTRA_STRIPE_LIVE_ALLOWLIST ?? '').split(',').map(s => s.trim()).filter(Boolean)
  return Boolean(userId) && ids.includes(userId!)
}

let client: Stripe | null = null
let clientKey = ''

/** Stripe-klient (fetch-baserad, utan automatiska omförsök). Null om Stripe inte är konfigurerat. */
export function getStripe(): Stripe | null {
  const key = secretKey()
  if (!key) return null
  if (!client || clientKey !== key) {
    client = new Stripe(key, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 0, telemetry: false })
    clientKey = key
  }
  return client
}

export function appBaseUrl(): string {
  return process.env.BETTER_AUTH_URL ?? process.env.NEXT_PUBLIC_BASE_URL ?? 'http://localhost:3000'
}
