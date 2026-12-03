-- Zoltra – migrering 26 (billing-review-notify-schema.sql) för Neon Production (noisy-bar-83666831/br-bitter-cake-b91gx9ub/neondb).
-- GENERERAD av npm run db:production-sql (lib/maintenance/productionMigrations.ts) – redigera inte för hand.
-- Kör i Neon SQL Editor med Production-grenen vald. Blocket är en egen transaktion och avbryts
-- utan ändringar vid fel identitet, saknad föregående migrering eller fel. Redan registrerad hoppas över.
-- Inga destruktiva operationer. Gör en backupgren i Neon först.

-- 26. billing-review-notify-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'billing-review-notify-schema.sql') THEN
    RAISE NOTICE 'billing-review-notify-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'scb-workplace-check-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering scb-workplace-check-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'notify') THEN
    RAISE EXCEPTION 'billing_reviews.notify finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'admin_claimed_at') THEN
    RAISE EXCEPTION 'billing_reviews.admin_claimed_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'admin_sent_at') THEN
    RAISE EXCEPTION 'billing_reviews.admin_sent_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'admin_attempts') THEN
    RAISE EXCEPTION 'billing_reviews.admin_attempts finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'customer_claimed_at') THEN
    RAISE EXCEPTION 'billing_reviews.customer_claimed_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'customer_sent_at') THEN
    RAISE EXCEPTION 'billing_reviews.customer_sent_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'customer_attempts') THEN
    RAISE EXCEPTION 'billing_reviews.customer_attempts finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'escalation_claimed_at') THEN
    RAISE EXCEPTION 'billing_reviews.escalation_claimed_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'escalation_sent_at') THEN
    RAISE EXCEPTION 'billing_reviews.escalation_sent_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'billing_reviews' AND column_name = 'escalation_attempts') THEN
    RAISE EXCEPTION 'billing_reviews.escalation_attempts finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  EXECUTE $mig$
-- Zoltra – aviseringar och påminnelser för billing_reviews (granskning av betalda köp utan förmåner).
-- Körs efter scb-workplace-check-schema.sql. Endast nya kolumner som får vara NULL och index: befintliga rader, värden
-- och historik ändras inte. Inga personuppgifter: bara tidpunkter och antal försök.
--
-- Varje kanal (administratör, kund, påminnelse efter 2 arbetsdagar) har tre kolumner:
--   *_claimed_at   tillfällig reservation medan ett mejl skickas. En reservation äldre än lease-tiden får tas över,
--                  så ett serveravbrott mitt i utskicket leder till ett nytt försök – aldrig till "skickat".
--   *_sent_at      sätts först när leverantören har bekräftat utskicket. Bara då räknas mejlet som skickat.
--   *_attempts     antal påbörjade försök (NULL = 0), för begränsning och felsökning.
--
-- notify: befintliga rader får NULL och aviseras aldrig i efterhand. Nya rader får true som standardvärde, så att
-- webhookens befintliga INSERT-satser inte behöver ändras.
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS notify BOOLEAN;
ALTER TABLE billing_reviews ALTER COLUMN notify SET DEFAULT true;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS admin_claimed_at TIMESTAMPTZ;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS admin_sent_at TIMESTAMPTZ;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS admin_attempts INTEGER;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS customer_claimed_at TIMESTAMPTZ;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS customer_sent_at TIMESTAMPTZ;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS customer_attempts INTEGER;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS escalation_claimed_at TIMESTAMPTZ;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS escalation_sent_at TIMESTAMPTZ;
ALTER TABLE billing_reviews ADD COLUMN IF NOT EXISTS escalation_attempts INTEGER;
-- Ohanterade ärenden (spärr i lib/usage.ts, påminnelse efter 2 arbetsdagar) och ärenden som väntar på avisering
CREATE INDEX IF NOT EXISTS billing_reviews_open_idx ON billing_reviews (user_id, type) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS billing_reviews_notify_idx ON billing_reviews (created_at)
  WHERE notify IS TRUE AND (admin_sent_at IS NULL OR customer_sent_at IS NULL OR (resolved_at IS NULL AND escalation_sent_at IS NULL));
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('billing-review-notify-schema.sql');
  RAISE NOTICE 'billing-review-notify-schema.sql körd och registrerad';
END $blk$;
