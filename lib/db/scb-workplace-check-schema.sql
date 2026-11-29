-- Zoltra – SCB:s spärrstatus per arbetsställe (docs/scb-integration.md, lib/leads/scbChecks.ts).
-- Körs efter suppression-test-drill-schema.sql. Endast en ny tabell – inga befintliga tabeller eller data ändras.
-- Råkoderna från SCB:s svar sparas (reklamSparrTyp, telefonSparrTyp, epostSparrTyp; bara 1 betyder ospärrat), så att
-- tolkningen kan ändras utan ny kontroll. Inga kontaktuppgifter och inga användarkopplingar. Skrivs bara av servern
-- efter ett verifierat SCB-svar. Saknad rad eller kontroll äldre än 14 dagar döljer kontaktuppgifterna.
CREATE TABLE IF NOT EXISTS scb_workplace_checks (
  cfar_nr       BIGINT PRIMARY KEY CHECK (cfar_nr > 0),
  reklam_code   SMALLINT,
  telefon_code  SMALLINT,
  epost_code    SMALLINT,
  status        TEXT NOT NULL CHECK (status IN ('verified', 'not_found')),
  checked_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS scb_workplace_checks_checked_idx ON scb_workplace_checks (checked_at);
