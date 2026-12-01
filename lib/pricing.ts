// Gemensam prisdefinition. Priserna i lib/plans.ts anges EXKLUSIVE 25 % moms (Pro 899 kr, Premium 1 499 kr):
// betalplanerna säljs endast till svenska företag. Stripe lägger på momsen en gång med den fasta svenska momssatsen
// (STRIPE_TAX_RATE_SE, lib/billing/config.ts). Momsbelopp och pris inklusive moms räknas fram härifrån.
export const VAT_RATE = 0.25

const round2 = (n: number) => Math.round(n * 100) / 100

/** Pris inklusive moms: 899 → 1 123,75 */
export function priceInclVat(priceExclVat: number): number {
  return round2(priceExclVat * (1 + VAT_RATE))
}

/** Momsen på ett pris exklusive moms: 899 → 224,75 */
export function vatAmount(priceExclVat: number): number {
  return round2(priceExclVat * VAT_RATE)
}

/**
 * Introduktionserbjudandet: procentuell rabatt på ordinarie pris under de första kalendermånaderna från
 * abonnemangsstart (Stripe-kupong med duration "repeating"). Rabatten räknas på samma pris som visas, så
 * erbjudandet förutsätter inget om momsen.
 */
export const INTRO_OFFER = { percentOff: 20, months: 2 } as const

/** Nya kunder kan få erbjudandet till och med 28 februari 2027: gränsen är 1 mars 2027 kl. 00.00 svensk tid (CET, UTC+1). */
export const INTRO_OFFER_ENDS_AT = new Date('2027-03-01T00:00:00+01:00')
export const INTRO_OFFER_LAST_DAY = '28 februari 2027'

/**
 * En rabatterad Checkout gäller till kampanjens slut och kan inte slutföras efter den. Stripe kräver att en session
 * gäller i minst 30 minuter; två minuters marginal för svarstider. Därefter visas och skapas bara ordinarie pris.
 */
export const INTRO_CHECKOUT_MIN_MS = 32 * 60 * 1000

/** Kan en ny kund starta en rabatterad Checkout vid tidpunkten? */
export function introOfferOpen(now: number): boolean {
  return now <= INTRO_OFFER_ENDS_AT.getTime() - INTRO_CHECKOUT_MIN_MS
}

/** 899 → 719,20 */
export function introPrice(price: number): number {
  return round2(price * (100 - INTRO_OFFER.percentOff) / 100)
}

/** Datum då introduktionspriset upphör: abonnemangsstart + erbjudandets månader (månadens sista dag vid behov). */
export function introOfferEndsAt(start: Date): Date {
  const end = new Date(start)
  const day = end.getUTCDate()
  end.setUTCDate(1)
  end.setUTCMonth(end.getUTCMonth() + INTRO_OFFER.months)
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()
  end.setUTCDate(Math.min(day, lastDay))
  return end
}

/** "719,20" eller "899" – öre visas bara när de behövs */
export function formatSek(amount: number): string {
  return amount.toLocaleString('sv-SE', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })
}
