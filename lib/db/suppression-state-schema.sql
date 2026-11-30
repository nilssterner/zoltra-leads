-- Zoltra – databasens identitet för spärrlistans externa ankare (GDPR etapp 2). Körs efter lead-follow-up-schema.sql.
-- Endast en ny tabell med högst en rad – inga befintliga data ändras. Raden skapas av administrationsskriptet
-- (init eller reconcile), aldrig av appen. db_id finns också i ankaret; en återställning till en tid före init,
-- eller en databas som kopierats från en annan, upptäcks därför (docs/gdpr-invandningar.md).
CREATE TABLE IF NOT EXISTS suppression_state (
  singleton  BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
  db_id      UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
