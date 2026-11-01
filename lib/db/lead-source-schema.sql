-- Zoltra – datakällans ursprung för sparade leads. Körs efter cost-log-schema.sql.
-- Lägger bara till en kolumn: befintliga rader ändras inte (NULL = äldre lead, räknas som Google Places
-- om place_id finns, annars som användarens egen uppgift).
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS source TEXT;
