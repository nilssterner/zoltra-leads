-- Zoltra – dokumentation av godkända villkorsversioner. Körs efter profile-schema.sql.
-- Endast en ny tabell – inga befintliga data ändras.

CREATE TABLE IF NOT EXISTS terms_acceptances (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document    TEXT NOT NULL,            -- 'villkor' (godkänd vid registrering) eller 'integritet' (visad vid registrering)
  version     TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, document, version)
);
