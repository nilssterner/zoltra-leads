-- Zoltra – sökhistorik: genomförda leadsökningar och resultat per användare, sparas i 30 dagar (högst 20 per konto).
-- Körs efter stripe-cancel-at-schema.sql. Endast en ny tabell och index – inga befintliga data ändras.
-- Raderas med kontot (ON DELETE CASCADE). Gallring: lib/leadSearches.ts.
CREATE TABLE IF NOT EXISTS lead_searches (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source     TEXT NOT NULL,
  -- Sökningens parametrar: bransch, ort, radie och valda SNI-koder
  params     JSONB NOT NULL,
  message    TEXT NOT NULL DEFAULT '',
  -- De leads som visades (utan kontaktuppgifter; de hämtas efteråt)
  results    JSONB NOT NULL,
  -- Hämtade kontaktuppgifter per lead-id
  contacts   JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lead_searches_user ON lead_searches (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_searches_created ON lead_searches (created_at);
