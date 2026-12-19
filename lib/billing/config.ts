import Stripe from 'stripe'
import { PLANS, type PlanId } from '@/lib/plans'
import { INTRO_OFFER, introOfferOpen } from '@/lib/pricing'
import { nowMs } from '@/lib/clock'

// Stripe-konfiguration (endast server). Nycklar läses från miljön och skickas aldrig till klienten.
//   STRIPE_SECRET_KEY        sk_test_… (lokalt och i test: ENDAST testnycklar)
//   STRIPE_WEBHOOK_SECRET    whsec_…
//   STRIPE_PRICE_PRO         price_… för Pro (899 kr/mån exkl. moms, tax_behavior exclusive); äldre pris-id efter komma
//   STRIPE_PRICE_PREMIUM     price_… för Premium (1 499 kr/mån exkl. moms, tax_behavior exclusive)
//   STRIPE_TAX_RATE_SE       txr_… fast svensk moms 25 % (exklusive, land SE) som läggs på abonnemanget
//   STRIPE_AUTOMATIC_TAX     får INTE vara satt: momsen läggs bara på en gång, med den fasta momssatsen
//   ZOLTRA_STRIPE_LIVE=1     krävs för att en live-nyckel ska användas, och bara i Vercel Production (VERCEL_ENV)
//   ZOLTRA_STRIPE_LIVE_ALLOWLIST  pilotfas i liveläge: kommaseparerade användar-id som får köpa och få betalplan
//   STRIPE_INTRO_COUPON      valfri kupong för introduktionserbjudandet (se nedan)

export type PaidPlanId = Extract<PlanId, 'pro' | 'pro_max'>

const PRICE_ENV: Record<PaidPlanId, string> = { pro: 'STRIPE_PRICE_PRO', pro_max: 'STRIPE_PRICE_PREMIUM' }

export function isPaidPlanId(value: unknown): value is PaidPlanId {
  return value === 'pro' || value === 'pro_max'
}

/** Hemlig nyckel om den får användas: testnycklar alltid, live-nycklar bara när liveModeAllowed() (Vercel Production). */
function secretKey(): string | null {
  const key = process.env.STRIPE_SECRET_KEY ?? ''
  if (key.startsWith('sk_test_')) return key
  if (key.startsWith('sk_live_') && liveModeAllowed()) return key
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

// ─── Introduktionserbjudande ───────────────────────────────────────────────
//   STRIPE_INTRO_COUPON   kupong-id för erbjudandet. Saknas den finns inget erbjudande (vanlig Checkout).

/**
 * Pågående introduktionsrabatt på abonnemanget, avgjort på servern från Stripe (abonnemanget hämtat med
 * expand: ['discounts']). Rabatten räknas som introduktionsrabatt om kupongen är STRIPE_INTRO_COUPON eller om
 * abonnemanget tecknades med introduktionspris (metadata introOffer = '1'). En rabatt som inte är expanderad på ett
 * sådant abonnemang räknas som pågående – spärren gäller hellre för länge än för kort.
 */
export function introDiscountActive(sub: Stripe.Subscription, nowSec = Math.floor(Date.now() / 1000)): boolean {
  const introSub = sub.metadata?.introOffer === '1'
  const introCoupon = introCouponId()
  return (sub.discounts ?? []).some(d => {
    if (typeof d === 'string') return introSub
    const coupon = d.source?.coupon ?? (d as { coupon?: string | Stripe.Coupon | null }).coupon
    const couponId = typeof coupon === 'string' ? coupon : coupon?.id
    return (introSub || (introCoupon != null && couponId === introCoupon)) && (d.end == null || d.end > nowSec)
  })
}

/**
 * Gemensam bedömning för abonnemangssidan och kundportalen: hämtar abonnemanget med rabatter från Stripe och avgör om
 * planbyte är spärrat av en pågående introduktionsrabatt. Kan Stripe inte nås räknas det som spärrat.
 */
export async function introPlanChangeLocked(stripe: Stripe, subscriptionId: string): Promise<boolean> {
  try {
    return introDiscountActive(await stripe.subscriptions.retrieve(subscriptionId, { expand: ['discounts'] }))
  } catch (err) {
    logStripeError('Abonnemanget kunde inte hämtas för kontroll av introduktionsrabatten', err)
    return true
  }
}

export const INTRO_PLAN_CHANGE_BLOCKED =
  'Du kan inte byta plan medan introduktionsrabatten gäller. När rabattperioden är slut kan du byta plan som vanligt. Uppsägning och betalningsmetod kan du hantera som vanligt.'

export function introCouponId(): string | null {
  return process.env.STRIPE_INTRO_COUPON?.trim() || null
}

/**
 * Visas och används erbjudandet? Kräver Stripe, ett kupong-id och att kampanjen pågår (Zoltras slutdatum, inte
 * kupongens redeem_by). Kupongen kontrolleras före varje Checkout.
 */
export function introOfferConfigured(now = nowMs()): boolean {
  return stripeConfigured() && Boolean(introCouponId()) && introOfferOpen(now)
}

/**
 * Kontrollerar att kupongen motsvarar erbjudandet som Zoltra visar: giltig, procentrabatt enligt INTRO_OFFER,
 * "repeating" i exakt så många månader, och inte begränsad till vissa produkter (rabatten ska följa med vid byte
 * mellan Pro och Premium). Returnerar en beskrivning av avvikelsen, eller null om kupongen stämmer.
 */
export function introCouponMismatch(coupon: Stripe.Coupon): string | null {
  if (!coupon.valid) return 'kupongen är inte giltig'
  if (coupon.amount_off != null || coupon.percent_off !== INTRO_OFFER.percentOff) return `rabatten är inte ${INTRO_OFFER.percentOff} %`
  if (coupon.duration !== 'repeating' || coupon.duration_in_months !== INTRO_OFFER.months) return `kupongen gäller inte exakt ${INTRO_OFFER.months} månader`
  if (coupon.applies_to?.products?.length) return 'kupongen är begränsad till vissa produkter'
  return null
}

export class IntroCouponError extends Error {}

const verifiedCoupons = new Map<string, number>()

/** Hämtar och kontrollerar kupongen i Stripe (cachas 10 minuter). Kastar IntroCouponError vid avvikelse. */
export async function assertIntroCoupon(stripe: Stripe, couponId: string): Promise<void> {
  const cachedAt = verifiedCoupons.get(couponId)
  if (cachedAt && Date.now() - cachedAt < 10 * 60 * 1000) return
  const problem = introCouponMismatch(await stripe.coupons.retrieve(couponId, { expand: ['applies_to'] }))
  if (problem) throw new IntroCouponError(`Introduktionskupongen: ${problem}`)
  verifiedCoupons.set(couponId, Date.now())
}

/** Teknisk logg för Stripe-fel utan nycklar eller kortuppgifter (typ, kod, meddelande och request-id). */
export function logStripeError(context: string, err: unknown): void {
  const e = err as { type?: string; code?: string; message?: string; requestId?: string; statusCode?: number }
  console.error(`[zoltra] ${context}:`, { type: e?.type, code: e?.code, status: e?.statusCode, requestId: e?.requestId, message: e?.message })
}

/**
 * Är liveläge tillåtet (live-nyckel och livehändelser)? Bara i Vercel Production med ZOLTRA_STRIPE_LIVE=1.
 * NODE_ENV är 'production' även i Vercel Preview, därför krävs VERCEL_ENV=production: Preview avvisar alltid liveläge.
 */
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
