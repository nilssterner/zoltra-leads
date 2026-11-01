// Gemensam prisdefinition. Priserna i lib/plans.ts anges INKLUSIVE 25 % moms (Pro 899 kr, Premium 1 499 kr)
// och är exakt det belopp kunden betalar. Exklusive moms och momsbelopp räknas fram härifrån –
// momsen läggs aldrig på priset en gång till.
export const VAT_RATE = 0.25

const round2 = (n: number) => Math.round(n * 100) / 100

/** 899 → 719,20 */
export function priceExclVat(priceInclVat: number): number {
  return round2(priceInclVat / (1 + VAT_RATE))
}

/** Momsen som ingår i ett pris inklusive moms: 899 → 179,80 */
export function vatIncluded(priceInclVat: number): number {
  return round2(priceInclVat - priceExclVat(priceInclVat))
}

/** "719,20" eller "899" – öre visas bara när de behövs */
export function formatSek(amount: number): string {
  return amount.toLocaleString('sv-SE', { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })
}
