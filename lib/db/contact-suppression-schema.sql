-- Zoltra – spärrade kontaktuppgifter efter invändningar mot direktmarknadsföring (GDPR artikel 21.2–3).
-- Körs efter intro-offer-schema.sql. Endast en ny tabell – inga befintliga data ändras.
-- Innehåller aldrig e-postadresser eller telefonnummer i klartext: value_hash är HMAC-SHA256 av det normaliserade
-- värdet med nyckeln ZOLTRA_SUPPRESSION_KEY (lib/leads/suppression.ts). Raderas inte med något konto.
-- Läggs till med det administrativa skriptet (npm run db:suppress), se docs/gdpr-invandningar.md.
CREATE TABLE IF NOT EXISTS contact_suppressions (
  value_hash  TEXT PRIMARY KEY CHECK (value_hash ~ '^(e1|p1):[0-9a-f]{64}$'),
  kind        TEXT NOT NULL CHECK (kind IN ('email', 'phone')),
  -- Ärendereferens i ärenderegistret, t.ex. INV-2026-001 (ingen personuppgift)
  request_ref TEXT NOT NULL CHECK (request_ref ~ '^INV-[0-9]{4}-[0-9]{3,6}$'),
  -- Hur begäran verifierades
  verified_by TEXT NOT NULL CHECK (verified_by IN ('email_reply', 'sms_code', 'phone_callback', 'company_representative')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((kind = 'email' AND value_hash LIKE 'e1:%') OR (kind = 'phone' AND value_hash LIKE 'p1:%'))
);
