/**
 * SCB:s spärrkoder, verifierade mot kodtabellerna 2026-11-29 (reklamsparrtypkoder, telefonsparrtypkoder,
 * epostsparrtypkoder). Bara kod 1 tillåter kontakt i respektive kanal:
 *   reklam:  1 Tar emot reklam, 2 Har frånsagt sig reklam (gäller all marknadsföring: post, telefon och e-post)
 *   telefon: 1 Ej telefonnummerspärrat, 2 Telefonnummerspärr telemarketing, 3 Nix-telefon
 *   e-post:  1 Ej epostspärrat, 2 Epostspärrat
 * Kodtabellerna hämtas inte för tolkningen: ett fel vid hämtningen kan därför inte öppna en spärr.
 * Egen modul så att både SCB-adaptern och spärrkontrollen (lib/leads/scbChecks.ts) kan använda den.
 */
export const SCB_UNBLOCKED_CODE = 1

/** Spärrad eller ej verifierad: allt utom exakt kod 1, även null, saknat och okänt värde (fail closed). */
export const isBlocked = (value: unknown): boolean => value !== SCB_UNBLOCKED_CODE
