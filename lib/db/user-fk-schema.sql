-- Zoltra – koppla äldre användartabeller till users så att all data raderas med kontot.
-- Körs efter history-leads-schema.sql. Lägger bara till begränsningar; inga rader ändras.
-- NOT VALID: gamla rader från den anonyma sessionen kontrolleras inte, men nya rader måste
-- tillhöra ett befintligt konto och ON DELETE CASCADE gäller direkt.

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead_contacts', 'outbox', 'sequences', 'sequence_enrollments', 'connected_accounts'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_user_id_fkey') THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE NOT VALID',
        t, t || '_user_id_fkey'
      );
    END IF;
  END LOOP;
END $$;
