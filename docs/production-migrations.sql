-- Zoltra – migreringar för Neon Production (noisy-bar-83666831/br-bitter-cake-b91gx9ub/neondb).
-- GENERERAD av npm run db:production-sql (lib/maintenance/productionMigrations.ts) – redigera inte för hand.
-- Kör ett block i taget i Neon SQL Editor med Production-grenen vald, i ordning. Varje block är en egen transaktion
-- och avbryts utan ändringar vid fel identitet, saknad föregående migrering eller fel. Redan registrerade hoppas över.
-- Inga destruktiva operationer. Gör en backupgren i Neon först. Se docs/production-lansering.md.

-- 17. lead-search-history-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'lead-search-history-schema.sql') THEN
    RAISE NOTICE 'lead-search-history-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'stripe-cancel-at-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering stripe-cancel-at-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  -- Specialfall: tabellen finns redan utan registrering – exakt de förväntade kolumnerna, typerna och NOT NULL,
  -- primärnyckeln och den främmande nyckeln till users med ON DELETE CASCADE
  IF to_regclass('public.lead_searches') IS NOT NULL AND (
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_searches') <> 8
    OR (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_searches' AND is_nullable = 'NO'
          AND (column_name, data_type) IN (('id', 'uuid'), ('user_id', 'text'), ('source', 'text'), ('params', 'jsonb'), ('message', 'text'), ('results', 'jsonb'), ('contacts', 'jsonb'), ('created_at', 'timestamp with time zone'))) <> 8
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lead_searches'::regclass AND contype = 'p'
          AND pg_get_constraintdef(oid) = 'PRIMARY KEY (id)')
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lead_searches'::regclass AND contype = 'f'
          AND pg_get_constraintdef(oid) = 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE')) THEN
    RAISE EXCEPTION 'lead_searches finns men stämmer inte med migreringen (kolumner, typer eller nycklar) – inget har ändrats';
  END IF;
  EXECUTE $mig$
-- Zoltra – sökhistorik: genomförda leadsökningar och resultat per användare, sparas i 30 dagar (högst 20 per konto).
-- Körs efter stripe-cancel-at-schema.sql. Endast en ny tabell och index – inga befintliga data ändras.
-- Raderas med kontot (ON DELETE CASCADE). Gallring: lib/leadSearches.ts.
CREATE TABLE IF NOT EXISTS lead_searches (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source     TEXT NOT NULL,
  -- Sökningens parametrar: bransch, ort, radie och valda SNI-koder
  params     JSONB NOT NULL,
  message    TEXT NOT NULL DEFAULT '',
  -- De leads som visades (utan kontaktuppgifter; de hämtas efteråt)
  results    JSONB NOT NULL,
  -- Hämtade kontaktuppgifter per lead-id
  contacts   JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lead_searches_user ON lead_searches (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_searches_created ON lead_searches (created_at);
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('lead-search-history-schema.sql');
  RAISE NOTICE 'lead-search-history-schema.sql körd och registrerad';
END $blk$;

-- 18. intro-offer-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'intro-offer-schema.sql') THEN
    RAISE NOTICE 'intro-offer-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'lead-search-history-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering lead-search-history-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF to_regclass('public.intro_offer_claims') IS NOT NULL THEN RAISE EXCEPTION 'intro_offer_claims finns redan utan registrering – kontrollera manuellt, inget har ändrats'; END IF;
  EXECUTE $mig$
-- Zoltra – introduktionserbjudandet (rabatt de första månaderna, se lib/billing/introOffer.ts).
-- Körs efter lead-search-history-schema.sql (se lib/db/migrations.json).

-- En rad per normaliserad e-postadress (samma HMAC-hash som free_credit_claims).
-- reserved_at: en rabatterad Checkout har skapats för kontot. redeemed_at: köpet är genomfört (verifierad webhook).
-- Ingen främmande nyckel: en utnyttjad rabatt ska finnas kvar om kontot raderas, så att ett nytt konto med samma
-- adress inte får rabatten igen. Endast reserverade (ej utnyttjade) rader tas bort vid kontoradering.
CREATE TABLE IF NOT EXISTS intro_offer_claims (
  email_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  reserved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  redeemed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_intro_offer_claims_user ON intro_offer_claims (user_id);
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('intro-offer-schema.sql');
  RAISE NOTICE 'intro-offer-schema.sql körd och registrerad';
END $blk$;

-- 19. contact-suppression-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'contact-suppression-schema.sql') THEN
    RAISE NOTICE 'contact-suppression-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'intro-offer-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering intro-offer-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF to_regclass('public.contact_suppressions') IS NOT NULL THEN RAISE EXCEPTION 'contact_suppressions finns redan utan registrering – kontrollera manuellt, inget har ändrats'; END IF;
  EXECUTE $mig$
-- Zoltra – spärrade kontaktuppgifter efter invändningar mot direktmarknadsföring (GDPR artikel 21.2–3).
-- Körs efter intro-offer-schema.sql. Endast en ny tabell – inga befintliga data ändras.
-- Innehåller aldrig e-postadresser eller telefonnummer i klartext: value_hash är HMAC-SHA256 av det normaliserade
-- värdet med nyckeln ZOLTRA_SUPPRESSION_KEY (lib/leads/suppression.ts). Raderas inte med något konto.
-- Läggs till med det administrativa skriptet (npm run db:suppress), se docs/gdpr-invandningar.md.
CREATE TABLE IF NOT EXISTS contact_suppressions (
  value_hash  TEXT PRIMARY KEY CHECK (value_hash ~ '^(e1|p1):[0-9a-f]{64}$'),
  kind        TEXT NOT NULL CHECK (kind IN ('email', 'phone')),
  -- Ärendereferens i ärenderegistret, t.ex. INV-2026-001 (ingen personuppgift)
  request_ref TEXT NOT NULL CHECK (request_ref ~ '^INV-[0-9]{4}-[0-9]{3,6}$'),
  -- Hur begäran verifierades
  verified_by TEXT NOT NULL CHECK (verified_by IN ('email_reply', 'sms_code', 'phone_callback', 'company_representative')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((kind = 'email' AND value_hash LIKE 'e1:%') OR (kind = 'phone' AND value_hash LIKE 'p1:%'))
);
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('contact-suppression-schema.sql');
  RAISE NOTICE 'contact-suppression-schema.sql körd och registrerad';
END $blk$;

-- 20. lead-details-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'lead-details-schema.sql') THEN
    RAISE NOTICE 'lead-details-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'contact-suppression-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering contact-suppression-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_contacts' AND column_name = 'industry') THEN
    RAISE EXCEPTION 'lead_contacts.industry finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_contacts' AND column_name = 'size_class') THEN
    RAISE EXCEPTION 'lead_contacts.size_class finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_contacts' AND column_name = 'contact_meta') THEN
    RAISE EXCEPTION 'lead_contacts.contact_meta finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  EXECUTE $mig$
-- Zoltra – företagsuppgifter för sparade leads. Körs efter contact-suppression-schema.sql.
-- Lägger bara till kolumner som får vara NULL: befintliga rader ändras inte (NULL = äldre lead, uppgiften saknas).
-- industry och size_class: bransch och storleksklass enligt SCB. contact_meta: källa, säkerhet och omfattning för
-- telefon, e-post och webbplats, t.ex. {"email": {"source": "scb", "status": "verified", "scope": "workplace"}}.
-- Inga nya personuppgifter – själva kontaktuppgifterna finns redan i email, phone och website.
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS industry TEXT;
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS size_class TEXT;
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS contact_meta JSONB;
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('lead-details-schema.sql');
  RAISE NOTICE 'lead-details-schema.sql körd och registrerad';
END $blk$;

-- 21. lead-follow-up-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'lead-follow-up-schema.sql') THEN
    RAISE NOTICE 'lead-follow-up-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'lead-details-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering lead-details-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_contacts' AND column_name = 'next_follow_up') THEN
    RAISE EXCEPTION 'lead_contacts.next_follow_up finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  EXECUTE $mig$
-- Zoltra – nästa uppföljning för sparade leads. Körs efter lead-details-schema.sql.
-- Lägger bara till en kolumn som får vara NULL: befintliga rader ändras inte (NULL = inget datum).
-- Datumet sparas som text ÅÅÅÅ-MM-DD (kalenderdatum utan tidszon). Anteckningar finns redan i kolumnen notes.
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS next_follow_up TEXT CHECK (next_follow_up ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('lead-follow-up-schema.sql');
  RAISE NOTICE 'lead-follow-up-schema.sql körd och registrerad';
END $blk$;

-- 22. suppression-state-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'suppression-state-schema.sql') THEN
    RAISE NOTICE 'suppression-state-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'lead-follow-up-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering lead-follow-up-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF to_regclass('public.suppression_state') IS NOT NULL THEN RAISE EXCEPTION 'suppression_state finns redan utan registrering – kontrollera manuellt, inget har ändrats'; END IF;
  EXECUTE $mig$
-- Zoltra – databasens identitet för spärrlistans externa ankare (GDPR etapp 2). Körs efter lead-follow-up-schema.sql.
-- Endast en ny tabell med högst en rad – inga befintliga data ändras. Raden skapas av administrationsskriptet
-- (init eller reconcile), aldrig av appen. db_id finns också i ankaret; en återställning till en tid före init,
-- eller en databas som kopierats från en annan, upptäcks därför (docs/gdpr-invandningar.md).
CREATE TABLE IF NOT EXISTS suppression_state (
  singleton  BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
  db_id      UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('suppression-state-schema.sql');
  RAISE NOTICE 'suppression-state-schema.sql körd och registrerad';
END $blk$;

-- 23. suppression-audit-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'suppression-audit-schema.sql') THEN
    RAISE NOTICE 'suppression-audit-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'suppression-state-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering suppression-state-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF to_regclass('public.suppression_audit') IS NOT NULL THEN RAISE EXCEPTION 'suppression_audit finns redan utan registrering – kontrollera manuellt, inget har ändrats'; END IF;
  EXECUTE $mig$
-- GDPR etapp 2: auditlogg för administrationen av spärrlistan (app/api/admin/suppressions).
-- En rad per åtgärd: administratör, åtgärd, ärendereferens, tidpunkt och resultat. Aldrig värdet, hashen eller nyckeln.
-- Raden skrivs innan åtgärden utförs (result = 'pending') och uppdateras efteråt; kan den inte skrivas utförs inget.
-- Ingen främmande nyckel: loggen finns kvar även om administratörens konto tas bort.
-- Samma poster skrivs också till miljöns privata Blob-lager (suppression-audit/), som överlever en återställning av
-- databasen. audit_id knyter ihop dem (inte id, som kan återanvändas efter en återställning).
CREATE TABLE IF NOT EXISTS suppression_audit (
  id            BIGSERIAL PRIMARY KEY,
  audit_id      UUID NOT NULL UNIQUE,
  admin_user_id TEXT NOT NULL,
  action        TEXT NOT NULL CHECK (action IN ('add', 'withdraw', 'verify', 'reconcile')),
  execute       BOOLEAN NOT NULL,
  request_ref   TEXT CHECK (request_ref IS NULL OR request_ref ~ '^INV-[0-9]{4}-[0-9]{3,6}$'),
  environment   TEXT NOT NULL,
  result        TEXT NOT NULL DEFAULT 'pending',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS suppression_audit_created_idx ON suppression_audit (created_at);
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('suppression-audit-schema.sql');
  RAISE NOTICE 'suppression-audit-schema.sql körd och registrerad';
END $blk$;

-- 24. suppression-test-drill-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'suppression-test-drill-schema.sql') THEN
    RAISE NOTICE 'suppression-test-drill-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'suppression-audit-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering suppression-audit-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'suppression_audit' AND column_name = 'test_drill') THEN
    RAISE EXCEPTION 'suppression_audit.test_drill finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;
  EXECUTE $mig$
-- Zoltra – övningsspärrar (GDPR etapp 2, docs/gdpr-invandningar.md). Körs efter suppression-audit-schema.sql.
-- Tillåter verified_by = 'test_drill', som uttryckligen markerar en övningsspärr (aldrig en verifierad begäran), och
-- kräver att sådana rader har en ärendereferens i den reserverade serien INV-ÅÅÅÅ-9xxxxx. Auditloggen får kolumnen
-- test_drill. Inga befintliga rader ändras; båda villkoren gäller redan för alla befintliga rader. Kan köras igen.
ALTER TABLE contact_suppressions DROP CONSTRAINT IF EXISTS contact_suppressions_verified_by_check;
ALTER TABLE contact_suppressions ADD CONSTRAINT contact_suppressions_verified_by_check
  CHECK (verified_by IN ('email_reply', 'sms_code', 'phone_callback', 'company_representative', 'test_drill'));
ALTER TABLE contact_suppressions DROP CONSTRAINT IF EXISTS contact_suppressions_test_drill_ref_check;
ALTER TABLE contact_suppressions ADD CONSTRAINT contact_suppressions_test_drill_ref_check
  CHECK (verified_by <> 'test_drill' OR request_ref ~ '^INV-[0-9]{4}-9[0-9]{5}$');
ALTER TABLE suppression_audit ADD COLUMN IF NOT EXISTS test_drill BOOLEAN NOT NULL DEFAULT false;
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('suppression-test-drill-schema.sql');
  RAISE NOTICE 'suppression-test-drill-schema.sql körd och registrerad';
END $blk$;

-- 25. scb-workplace-check-schema.sql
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
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'scb-workplace-check-schema.sql') THEN
    RAISE NOTICE 'scb-workplace-check-schema.sql är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = 'suppression-test-drill-schema.sql') THEN
    RAISE EXCEPTION 'Föregående migrering suppression-test-drill-schema.sql är inte registrerad – inget har ändrats';
  END IF;
  IF to_regclass('public.scb_workplace_checks') IS NOT NULL THEN RAISE EXCEPTION 'scb_workplace_checks finns redan utan registrering – kontrollera manuellt, inget har ändrats'; END IF;
  EXECUTE $mig$
-- Zoltra – SCB:s spärrstatus per arbetsställe (docs/scb-integration.md, lib/leads/scbChecks.ts).
-- Körs efter suppression-test-drill-schema.sql. Endast en ny tabell – inga befintliga tabeller eller data ändras.
-- Råkoderna från SCB:s svar sparas (reklamSparrTyp, telefonSparrTyp, epostSparrTyp; bara 1 betyder ospärrat), så att
-- tolkningen kan ändras utan ny kontroll. Inga kontaktuppgifter och inga användarkopplingar. Skrivs bara av servern
-- efter ett verifierat SCB-svar. Saknad rad eller kontroll äldre än 14 dagar döljer kontaktuppgifterna.
CREATE TABLE IF NOT EXISTS scb_workplace_checks (
  cfar_nr       BIGINT PRIMARY KEY CHECK (cfar_nr > 0),
  reklam_code   SMALLINT,
  telefon_code  SMALLINT,
  epost_code    SMALLINT,
  status        TEXT NOT NULL CHECK (status IN ('verified', 'not_found')),
  checked_at    TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS scb_workplace_checks_checked_idx ON scb_workplace_checks (checked_at);
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('scb-workplace-check-schema.sql');
  RAISE NOTICE 'scb-workplace-check-schema.sql körd och registrerad';
END $blk$;
