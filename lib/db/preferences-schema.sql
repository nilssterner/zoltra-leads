-- Zoltra – sparade inställningar per användare (mejlgeneratorn).
-- Körs efter auth-schema.sql (se lib/db/migrations.json).

CREATE TABLE IF NOT EXISTS user_preferences (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email_tone     TEXT NOT NULL CHECK (email_tone IN ('Professionell', 'Personlig', 'Avslappnad', 'Säljande')),
  email_length   TEXT NOT NULL CHECK (email_length IN ('Kort', 'Medel', 'Långt')),
  email_language TEXT NOT NULL CHECK (email_language IN ('Svenska', 'Engelska')),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
