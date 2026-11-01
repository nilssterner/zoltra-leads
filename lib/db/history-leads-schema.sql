-- Zoltra – historik över mejlgenereringar och sparade leads. Körs efter credits-schema.sql.
-- Endast nya tabeller, kolumner och index – inga befintliga data ändras.

-- Historik: varje lyckad mejlgenerering per användare, med valt och ev. redigerat förslag
CREATE TABLE IF NOT EXISTS email_generations (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  form_data        JSONB NOT NULL,
  result           JSONB NOT NULL,
  selected_index   INTEGER CHECK (selected_index BETWEEN 0 AND 2),
  selected_subject TEXT,
  selected_body    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_generations_user ON email_generations (user_id, created_at DESC);

-- Sparade leads: verifierade uppgifter från Google Places
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS place_id TEXT;
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS website  TEXT NOT NULL DEFAULT '';
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS phone    TEXT NOT NULL DEFAULT '';
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS address  TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_user_place ON lead_contacts (user_id, place_id) WHERE place_id IS NOT NULL;
