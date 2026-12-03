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
