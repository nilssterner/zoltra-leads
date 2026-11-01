-- Zoltra – kreditsystem. Körs efter billing-schema.sql (se lib/db/migrations.json).

-- Förbrukade krediter per användare och period (Free: en enda period, betalplaner: betald period)
ALTER TABLE usage_counters
  ADD COLUMN IF NOT EXISTS credits_used INTEGER NOT NULL DEFAULT 0 CHECK (credits_used >= 0);

-- Free-krediter ges en gång per normaliserad e-postadress (lagras som SHA-256-hash).
-- Ingen främmande nyckel: raden ska finnas kvar om kontot raderas, så att ett nytt konto
-- med samma adress inte får nya gratiskrediter.
CREATE TABLE IF NOT EXISTS free_credit_claims (
  email_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
