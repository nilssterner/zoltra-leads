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
