-- Zoltra – företagsuppgifter för sparade leads. Körs efter contact-suppression-schema.sql.
-- Lägger bara till kolumner som får vara NULL: befintliga rader ändras inte (NULL = äldre lead, uppgiften saknas).
-- industry och size_class: bransch och storleksklass enligt SCB. contact_meta: källa, säkerhet och omfattning för
-- telefon, e-post och webbplats, t.ex. {"email": {"source": "scb", "status": "verified", "scope": "workplace"}}.
-- Inga nya personuppgifter – själva kontaktuppgifterna finns redan i email, phone och website.
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS industry TEXT;
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS size_class TEXT;
ALTER TABLE lead_contacts ADD COLUMN IF NOT EXISTS contact_meta JSONB;
