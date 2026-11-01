-- Zoltra – logg över externa API-anrop och uppskattad kostnad (för uppföljning av kostnad per sökning och mejlgenerering).
-- Körs efter security-schema.sql. Innehåller inga personuppgifter: varken användar-id, sökord eller företagsnamn.
CREATE TABLE IF NOT EXISTS api_cost_log (
  id             BIGSERIAL PRIMARY KEY,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  operation      TEXT NOT NULL,          -- 'leadSearch' | 'emailGeneration'
  item           TEXT NOT NULL,          -- t.ex. 'google:geocoding', 'google:places-text-search', 'anthropic:claude-sonnet-4-6'
  calls          INTEGER NOT NULL DEFAULT 1,
  input_tokens   INTEGER,
  output_tokens  INTEGER,
  estimated_usd  NUMERIC(12, 6) NOT NULL,
  live_test      BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_api_cost_log_created ON api_cost_log (created_at);
