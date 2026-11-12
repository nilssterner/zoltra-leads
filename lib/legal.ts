// Versioner av juridiska dokument. Höj versionen när innehållet ändras väsentligt.
// Godkänd version sparas per användare vid registrering (tabellen terms_acceptances).
export const LEGAL_VERSIONS = {
  villkor: '2026-11-02',
  integritet: '2026-11-12',
  abonnemangsvillkor: '2026-11-12.2',
} as const

export type LegalDocument = keyof typeof LEGAL_VERSIONS
