-- Zoltra – migrering 28 (billing-review-subscription-schema.sql) för Neon Production (noisy-bar-83666831/br-bitter-cake-b91gx9ub/neondb).
-- GENERERAD av npm run db:production-sql (lib/maintenance/productionMigrations.ts) – redigera inte för hand.
-- Kör i Neon SQL Editor med Production-grenen vald. Blocket är en egen transaktion och avbryts
-- utan ändringar vid fel identitet, saknad föregående migrering eller fel. Redan registrerad hoppas över.
-- Inga destruktiva operationer. Gör en backupgren i Neon först.

-- 28. billing-review-subscription-schema.sql
DO $blk$
BEGIN
  IF (SELECT count(*) FROM pg_settings WHERE name IN ('neon.project_id', 'neon.branch_id')
        AND source IN ('default', 'environment variable', 'configuration file', 'command line', 'global', 'override')) <> 2
     OR current_setting('neon.project_id', true) IS DISTINCT FROM 'noisy-bar-83666831'
     OR current_setting('neon.branch_id', true) IS DISTINCT FROM 'br-bitter-cake-b91gx9ub'
     OR current_database() <> 'neondb' THEN
    RAISE EXCEPTION 'Inte Neon Production (noisy-bar-83666831/br-bitter-cake-b91gx9ub/neondb) – inget har ändrats';
  END IF;
  IF to_regclass('public.schema_migrations') IS NULL THEN RAISE EXCEPTION 'schema_migrations saknas – inget har ändrats'; END IF;
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'billing-review-subscription-schema.sql') THEN
    RAISE NOTICE 'billing-review-subscription-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'billing-review-audit-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering billing-review-audit-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'stripe_subscription_id') THEN
    RAISE EXCEPTION 'billing_reviews.stripe_subscription_id finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  EXECUTE $mig$
-- Zoltra – granskningsärenden per abonnemang (billing_reviews) och åtgärden retry_notify i auditloggen.
-- Körs efter billing-review-audit-schema.sql. Additiv: en ny kolumn som får vara NULL, ett index, ett utökat
-- villkor och en skyddstrigger. Befintliga rader, värden och historik ändras inte. Kan köras igen.
--
-- stripe_subscription_id: abonnemanget ärendet gäller. Gör det möjligt att låta spärren gälla det aktuella
-- abonnemanget, så att ett avvisat och Stripe-verifierat historiskt abonnemang inte spärrar ett nytt, korrekt köp.
-- Rader utan abonnemangs-id (alla befintliga) gäller fortsatt hela kontot (restriktivt). Värdet sätts en gång och
-- kan sedan inte ändras, så att ett ärende aldrig flyttas till ett annat abonnemang.
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;
CREATE INDEX IF NOT EXISTS billing_reviews_user_subscription_idx ON billing_reviews (user_id, stripe_subscription_id);

CREATE OR REPLACE FUNCTION billing_reviews_subscription_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.stripe_subscription_id IS NOT NULL AND NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id THEN
    RAISE EXCEPTION 'Abonnemanget i billing_reviews kan inte ändras';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE OR REPLACE TRIGGER billing_reviews_subscription_guard BEFORE UPDATE ON billing_reviews
  FOR EACH ROW EXECUTE FUNCTION billing_reviews_subscription_guard();

-- Auditloggen: även nytt försök med en avisering som gett upp (retry_notify). Alla befintliga rader uppfyller villkoret.
ALTER TABLE billing_review_audit DROP CONSTRAINT IF EXISTS billing_review_audit_action_check;
ALTER TABLE billing_review_audit ADD CONSTRAINT billing_review_audit_action_check
  CHECK (action IN ('approve', 'reject', 'verify_stripe', 'retry_notify'));
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('billing-review-subscription-schema.sql');
  RAISE NOTICE 'billing-review-subscription-schema.sql körd och registrerad';
END $blk$;
