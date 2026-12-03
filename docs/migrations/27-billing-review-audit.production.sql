-- Zoltra – migrering 27 (billing-review-audit-schema.sql) för Neon Production (noisy-bar-83666831/br-bitter-cake-b91gx9ub/neondb).
-- GENERERAD av npm run db:production-sql (lib/maintenance/productionMigrations.ts) – redigera inte för hand.
-- Kör i Neon SQL Editor med Production-grenen vald. Blocket är en egen transaktion och avbryts
-- utan ändringar vid fel identitet, saknad föregående migrering eller fel. Redan registrerad hoppas över.
-- Inga destruktiva operationer. Gör en backupgren i Neon först.

-- 27. billing-review-audit-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'billing-review-audit-schema.sql') THEN
    RAISE NOTICE 'billing-review-audit-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'billing-review-notify-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering billing-review-notify-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF to_regclass('public.billing_review_audit') IS NOT NULL THEN RAISE EXCEPTION 'billing_review_audit finns redan utan registrering – kontrollera manuellt, inget har ändrats'; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'decision') THEN
    RAISE EXCEPTION 'billing_reviews.decision finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'decided_at') THEN
    RAISE EXCEPTION 'billing_reviews.decided_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'decided_by') THEN
    RAISE EXCEPTION 'billing_reviews.decided_by finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'decision_audit_id') THEN
    RAISE EXCEPTION 'billing_reviews.decision_audit_id finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'stripe_verified_at') THEN
    RAISE EXCEPTION 'billing_reviews.stripe_verified_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'stripe_verified_by') THEN
    RAISE EXCEPTION 'billing_reviews.stripe_verified_by finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'stripe_verified_audit_id') THEN
    RAISE EXCEPTION 'billing_reviews.stripe_verified_audit_id finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  EXECUTE $mig$
-- Zoltra – revisionssäker hantering av billing_reviews (granskning av betalda köp utan förmåner).
-- Körs efter billing-review-notify-schema.sql. Additiv: en ny tabell, nya kolumner som får vara NULL, villkor,
-- index och skyddstriggrar. Befintliga rader och värden ändras inte. Inga personuppgifter eller fritext. Kan köras igen
-- (villkoren, funktionerna och triggrarna är migreringens egna och ersätts med samma definition).
--
-- Beslut i billing_reviews (sätts en gång och kan sedan inte ändras):
--   decision            'approved' eller 'rejected'. Bara 'approved' får släppa spärren – aldrig resolved_at ensamt.
--   decided_at/_by      när och av vilken administratör (användar-id), decision_audit_id = auditraden.
--   stripe_verified_*   endast för 'rejected': manuell återbetalning och uppsägning har verifierats i Stripe. Ett
--                       avvisat köp ger aldrig betalda förmåner, inte heller efter verifieringen.
-- Befintliga rader får decision NULL och räknas som ohanterade.
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS decision TEXT;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS decided_by TEXT;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS decision_audit_id UUID;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS stripe_verified_at TIMESTAMPTZ;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS stripe_verified_by TEXT;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS stripe_verified_audit_id UUID;
ALTER TABLE billing_reviews DROP CONSTRAINT IF EXISTS billing_reviews_decision_check;
ALTER TABLE billing_reviews ADD CONSTRAINT billing_reviews_decision_check
  CHECK (decision IS NULL OR decision IN ('approved', 'rejected'));
ALTER TABLE billing_reviews DROP CONSTRAINT IF EXISTS billing_reviews_decision_fields_check;
ALTER TABLE billing_reviews ADD CONSTRAINT billing_reviews_decision_fields_check
  CHECK ((decision IS NULL) = (decided_at IS NULL) AND (decision IS NULL) = (decided_by IS NULL)
     AND (decision IS NULL) = (decision_audit_id IS NULL));
ALTER TABLE billing_reviews DROP CONSTRAINT IF EXISTS billing_reviews_stripe_verified_check;
ALTER TABLE billing_reviews ADD CONSTRAINT billing_reviews_stripe_verified_check
  CHECK ((stripe_verified_at IS NULL) = (stripe_verified_by IS NULL)
     AND (stripe_verified_at IS NULL) = (stripe_verified_audit_id IS NULL)
     AND (stripe_verified_at IS NULL OR decision IS NOT DISTINCT FROM 'rejected'));
CREATE INDEX IF NOT EXISTS billing_reviews_undecided_idx ON billing_reviews (user_id, type) WHERE decision IS NULL;

-- Ett beslut och en Stripe-verifiering kan inte ändras eller tas bort när de väl är satta (även inte via SQL Editor).
CREATE OR REPLACE FUNCTION billing_reviews_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.decision IS NOT NULL AND (NEW.decision IS DISTINCT FROM OLD.decision OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
      OR NEW.decided_by IS DISTINCT FROM OLD.decided_by OR NEW.decision_audit_id IS DISTINCT FROM OLD.decision_audit_id) THEN
    RAISE EXCEPTION 'Beslutet i billing_reviews kan inte ändras';
  END IF;
  IF OLD.stripe_verified_at IS NOT NULL AND (NEW.stripe_verified_at IS DISTINCT FROM OLD.stripe_verified_at
      OR NEW.stripe_verified_by IS DISTINCT FROM OLD.stripe_verified_by OR NEW.stripe_verified_audit_id IS DISTINCT FROM OLD.stripe_verified_audit_id) THEN
    RAISE EXCEPTION 'Stripe-verifieringen i billing_reviews kan inte ändras';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE OR REPLACE TRIGGER billing_reviews_decision_guard BEFORE UPDATE ON billing_reviews
  FOR EACH ROW EXECUTE FUNCTION billing_reviews_decision_guard();

-- Auditlogg: en rad per åtgärd. Skrivs med result 'pending' innan åtgärden utförs och avslutas en gång (ok, failed
-- eller denied). Ingen främmande nyckel: loggen finns kvar även om ärendet eller administratörens konto tas bort.
CREATE TABLE IF NOT EXISTS billing_review_audit (
  id            BIGSERIAL PRIMARY KEY,
  audit_id      UUID NOT NULL UNIQUE,
  review_id     BIGINT NOT NULL,
  admin_user_id TEXT NOT NULL,
  action        TEXT NOT NULL CHECK (action IN ('approve', 'reject', 'verify_stripe')),
  environment   TEXT NOT NULL,
  result        TEXT NOT NULL DEFAULT 'pending' CHECK (result IN ('pending', 'ok', 'failed', 'denied')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ,
  CHECK ((result = 'pending') = (finished_at IS NULL))
);
CREATE INDEX IF NOT EXISTS billing_review_audit_review_idx ON billing_review_audit (review_id, created_at);

-- Auditloggen är bara tilläggbar: rader kan inte tas bort, och bara en pågående rad får avslutas (result, finished_at).
CREATE OR REPLACE FUNCTION billing_review_audit_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'billing_review_audit kan inte raderas'; END IF;
  IF OLD.result <> 'pending' OR NEW.id IS DISTINCT FROM OLD.id OR NEW.audit_id IS DISTINCT FROM OLD.audit_id
      OR NEW.review_id IS DISTINCT FROM OLD.review_id OR NEW.admin_user_id IS DISTINCT FROM OLD.admin_user_id
      OR NEW.action IS DISTINCT FROM OLD.action OR NEW.environment IS DISTINCT FROM OLD.environment
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'billing_review_audit kan bara avsluta en pågående rad';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE OR REPLACE TRIGGER billing_review_audit_guard BEFORE UPDATE OR DELETE ON billing_review_audit
  FOR EACH ROW EXECUTE FUNCTION billing_review_audit_guard();
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('billing-review-audit-schema.sql');
  RAISE NOTICE 'billing-review-audit-schema.sql körd och registrerad';
END $blk$;
