// Versioner av juridiska dokument. Höj versionen när innehållet ändras väsentligt.
// Godkänd version sparas per användare vid registrering (tabellen terms_acceptances).
export const LEGAL_VERSIONS = {
  villkor: '2026-10-28',
  integritet: '2026-10-28',
  abonnemangsvillkor: '2026-10-25',
} as const

export type LegalDocument = keyof typeof LEGAL_VERSIONS
