-- Zoltra – kostnadslogg v2. Körs efter stripe-paid-plan-schema.sql. Lägger bara till kolumner och en tabell.

-- Varje rad: 'mock' (testdata, ingen kostnad), 'test' (automatiska tester), 'live_test' (lokalt testläge) eller 'production'
ALTER TABLE api_cost_log ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'production';
-- Grupperar alla anrop i EN leadsökning eller mejlgenerering (inget användar-id i loggen)
ALTER TABLE api_cost_log ADD COLUMN IF NOT EXISTS request_id UUID;
-- Anropet gjordes men misslyckades (t.ex. fel från AI-tjänsten)
ALTER TABLE api_cost_log ADD COLUMN IF NOT EXISTS failed BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_api_cost_log_request ON api_cost_log (request_id);

-- Uppskattad kostnad per konto och kalendermånad (förbrukningsdata som usage_counters; raderas med kontot)
CREATE TABLE IF NOT EXISTS user_api_costs (
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month          DATE NOT NULL,
  operation      TEXT NOT NULL,
  mode           TEXT NOT NULL,
  requests       INTEGER NOT NULL DEFAULT 0,
  external_calls INTEGER NOT NULL DEFAULT 0,
  input_tokens   BIGINT NOT NULL DEFAULT 0,
  output_tokens  BIGINT NOT NULL DEFAULT 0,
  estimated_usd  NUMERIC(12, 6) NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, month, operation, mode)
);
