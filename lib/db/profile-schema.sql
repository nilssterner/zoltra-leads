-- Zoltra – företagsprofil per användare (steg 1 "Om ditt företag"). Körs efter user-fk-schema.sql.
-- Endast en ny tabell – inga befintliga data ändras.

CREATE TABLE IF NOT EXISTS company_profiles (
  user_id         TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company_name    TEXT NOT NULL,
  description     TEXT NOT NULL,
  target_audience TEXT NOT NULL,
  city            TEXT NOT NULL DEFAULT '',
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
