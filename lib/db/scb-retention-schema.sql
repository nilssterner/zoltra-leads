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
