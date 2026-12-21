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

/** "1 123,75" eller "899" – öre visas bara när de behövs */
export function formatSek(amount: number): string {
  return amount.toLocaleString('sv-SE', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })
}
