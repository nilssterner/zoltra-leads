-- Zoltra – schemalagd uppsägning från Stripe (cancel_at). Körs efter cost-log-v2-schema.sql. Lägger bara till en kolumn.
-- Stripe markerar uppsägning antingen med cancel_at_period_end eller med cancel_at (tidpunkt då abonnemanget upphör).
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS cancel_at TIMESTAMPTZ;
