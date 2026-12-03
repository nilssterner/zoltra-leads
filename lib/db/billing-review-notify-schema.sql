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
