-- Zoltra – introduktionserbjudandet (rabatt de första månaderna, se lib/billing/introOffer.ts).
-- Körs efter lead-search-history-schema.sql (se lib/db/migrations.json).

-- En rad per normaliserad e-postadress (samma HMAC-hash som free_credit_claims).
-- reserved_at: en rabatterad Checkout har skapats för kontot. redeemed_at: köpet är genomfört (verifierad webhook).
-- Ingen främmande nyckel: en utnyttjad rabatt ska finnas kvar om kontot raderas, så att ett nytt konto med samma
-- adress inte får rabatten igen. Endast reserverade (ej utnyttjade) rader tas bort vid kontoradering.
CREATE TABLE IF NOT EXISTS intro_offer_claims (
  email_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  redeemed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_intro_offer_claims_user ON intro_offer_claims (user_id);
