-- Zoltra – nästa uppföljning för sparade leads. Körs efter lead-details-schema.sql.
-- Lägger bara till en kolumn som får vara NULL: befintliga rader ändras inte (NULL = inget datum).
-- Datumet sparas som text ÅÅÅÅ-MM-DD (kalenderdatum utan tidszon). Anteckningar finns redan i kolumnen notes.
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS next_follow_up TEXT CHECK (next_follow_up ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$');
