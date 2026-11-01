-- Zoltra – gemensam rate limiting, kostnadstak och skydd mot parallella anrop (delas mellan serverinstanser).
-- Körs efter account-schema.sql. Endast nya tabeller – inga befintliga data ändras.

-- Rate limiting: ett fönster per nyckel (t.ex. IP eller användare + funktion)
CREATE TABLE IF NOT EXISTS api_rate_limits (
  key          TEXT PRIMARY KEY,
  window_start TIMESTAMPTZ NOT NULL,
  count        INTEGER NOT NULL
);

-- Dagliga kostnadstak för externa API-anrop, globalt och per användare
CREATE TABLE IF NOT EXISTS daily_caps (
  day   DATE NOT NULL,
  key   TEXT NOT NULL,
  units INTEGER NOT NULL CHECK (units >= 0),
  PRIMARY KEY (day, key)
);

-- Pågående kostsamma anrop: högst ett åt gången per användare och funktion
CREATE TABLE IF NOT EXISTS inflight_requests (
  key        TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
