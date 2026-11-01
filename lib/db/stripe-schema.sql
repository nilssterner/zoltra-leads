-- Zoltra – Stripe-abonnemang. Körs efter lead-source-schema.sql. Lägger bara till kolumner och tabeller.

-- Abonnemangets verifierade status (sätts endast av verifierade webhooks)
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS stripe_price_id TEXT;
-- Slutet på den senast BETALDA perioden (från invoice.paid). Krediter ges bara för betald period.
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS paid_through TIMESTAMPTZ;
-- Stripe-händelsens tidpunkt (unix sekunder) för senast tillämpade abonnemangsstatus – äldre händelser ignoreras
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS stripe_event_at BIGINT;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS last_payment_failed_at TIMESTAMPTZ;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS canceled_at TIMESTAMPTZ;

-- Köparens val i Zoltra före Checkout: kundtyp, godkända villkor och samtycke till omedelbar start.
-- Underlag för ångerrätt – de juridiska följderna är inte bestämda (se docs/stripe.md).
CREATE TABLE IF NOT EXISTS billing_consents (
  id                       BIGSERIAL PRIMARY KEY,
  user_id                  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id                  TEXT NOT NULL,
  customer_type            TEXT NOT NULL CHECK (customer_type IN ('konsument', 'foretag')),
  terms_version            TEXT NOT NULL,
  immediate_start_consent  BOOLEAN NOT NULL,
  checkout_session_id      TEXT UNIQUE,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_billing_consents_user ON billing_consents (user_id);

-- Återbetalningar och tvister för manuell granskning (ingen automatisk ändring av krediter)
CREATE TABLE IF NOT EXISTS billing_reviews (
  id               BIGSERIAL PRIMARY KEY,
  stripe_event_id  TEXT NOT NULL UNIQUE,
  type             TEXT NOT NULL,
  user_id          TEXT REFERENCES users(id) ON DELETE SET NULL,
  amount           INTEGER,
  currency         TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at      TIMESTAMPTZ
);
