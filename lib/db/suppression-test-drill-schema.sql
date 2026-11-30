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
