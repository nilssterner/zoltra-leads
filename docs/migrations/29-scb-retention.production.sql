-- Zoltra – migrering 29 (scb-retention-schema.sql) för Neon Production (noisy-bar-83666831/br-bitter-cake-b91gx9ub/neondb).
-- GENERERAD av npm run db:production-sql (lib/maintenance/productionMigrations.ts) – redigera inte för hand.
-- Kör i Neon SQL Editor med Production-grenen vald. Blocket är en egen transaktion och avbryts
-- utan ändringar vid fel identitet, saknad föregående migrering eller fel. Redan registrerad hoppas över.
-- Inga destruktiva operationer. Gör en backupgren i Neon först.

-- 29. scb-retention-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'scb-retention-schema.sql') THEN
    RAISE NOTICE 'scb-retention-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'billing-review-subscription-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering billing-review-subscription-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_contacts' AND column_name = 'scb_stored_at') THEN
    RAISE EXCEPTION 'lead_contacts.scb_stored_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_contacts' AND column_name = 'scb_purged_at') THEN
    RAISE EXCEPTION 'lead_contacts.scb_purged_at finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'email_generations' AND column_name = 'scb_data') THEN
    RAISE EXCEPTION 'email_generations.scb_data finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  EXECUTE $mig$
-- Zoltra – lagring av SCB-uppgifter i högst 30 dagar (rensning efter 28 dagar, lib/leads/scbRetention.ts).
-- Körs efter billing-review-subscription-schema.sql. Additiv: nya kolumner som får vara NULL, ett index och en
-- skyddstrigger. Befintliga rader och värden ändras inte och inget raderas här; rensningen görs av den dagliga
-- cron-körningen. Kan köras igen (trigger och funktion ersätts med samma definition).
--
-- lead_contacts.scb_stored_at: när SCB-uppgifterna i ett sparat lead först lagrades. Sätts en gång och kan sedan inte
--   ändras – nytt sparande eller den dagliga spärrkontrollen förlänger aldrig tiden. Befintliga SCB-leads har NULL
--   och räknas konservativt från created_at (tiden leadet först sparades).
-- lead_contacts.scb_purged_at: när registeruppgifterna rensades (inga registeruppgifter sparas om rensningen).
-- email_generations.scb_data: true om mottagaren kom från SCB, false om inte. Befintliga poster har NULL och räknas
--   konservativt som SCB när de innehåller mottagaruppgifter.
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS scb_stored_at TIMESTAMPTZ;
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS scb_purged_at TIMESTAMPTZ;
ALTER TABLE email_generations ADD COLUMN IF NOT EXISTS scb_data BOOLEAN;
CREATE INDEX IF NOT EXISTS lead_contacts_scb_retention_idx ON lead_contacts ((COALESCE(scb_stored_at, created_at)))
  WHERE source = 'scb' AND scb_purged_at IS NULL;

CREATE OR REPLACE FUNCTION lead_contacts_scb_stored_guard() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.scb_stored_at IS NOT NULL AND NEW.scb_stored_at IS DISTINCT FROM OLD.scb_stored_at THEN
    RAISE EXCEPTION 'scb_stored_at i lead_contacts kan inte ändras';
  END IF;
  IF OLD.scb_purged_at IS NOT NULL AND NEW.scb_purged_at IS DISTINCT FROM OLD.scb_purged_at THEN
    RAISE EXCEPTION 'scb_purged_at i lead_contacts kan inte ändras';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE OR REPLACE TRIGGER lead_contacts_scb_stored_guard BEFORE UPDATE ON lead_contacts
  FOR EACH ROW EXECUTE FUNCTION lead_contacts_scb_stored_guard();
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('scb-retention-schema.sql');
  RAISE NOTICE 'scb-retention-schema.sql körd och registrerad';
END $blk$;
