-- Zoltra – förberedelse för abonnemang (Stripe) och serverstyrda kvoter.
-- Körs EFTER auth-schema.sql:  psql $DATABASE_URL -f lib/db/billing-schema.sql
-- Ingen betalningslogik ännu: alla konton får en Free-rad vid registrering och
-- planen kan bara ändras på servern (senare via Stripe-webhooks).

-- ─── Abonnemang: ett personligt abonnemang per användare ────────────────────
CREATE TABLE IF NOT EXISTS subscriptions (
  user_id                TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan_id                TEXT NOT NULL DEFAULT 'free'
                         CHECK (plan_id IN ('free', 'start', 'pro', 'pro_max')),
  status                 TEXT NOT NULL DEFAULT 'active',
  -- Stripe-status: 'trialing' | 'active' | 'past_due' | 'canceled' | 'unpaid' | 'incomplete'
  stripe_customer_id     TEXT UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  current_period_start   TIMESTAMPTZ,
  current_period_end     TIMESTAMPTZ,
  cancel_at_period_end   BOOLEAN NOT NULL DEFAULT false,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── Förbrukning per användare och kvotperiod ───────────────────────────────
CREATE TABLE IF NOT EXISTS usage_counters (
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period_start     TIMESTAMPTZ NOT NULL,
  leads_used       INTEGER NOT NULL DEFAULT 0 CHECK (leads_used >= 0),
  generations_used INTEGER NOT NULL DEFAULT 0 CHECK (generations_used >= 0),
  sends_used       INTEGER NOT NULL DEFAULT 0 CHECK (sends_used >= 0),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, period_start)
);

-- ─── Hanterade Stripe-händelser (idempotenta webhooks) ──────────────────────
CREATE TABLE IF NOT EXISTS stripe_events (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
