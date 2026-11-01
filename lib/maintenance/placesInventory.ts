import type { PoolClient } from 'pg'

// Skrivskyddad inventering av sparat innehåll som kan härröra från Google Places.
// Underlag för beslut om lagring (se docs/places-arkitektur.md). Ändrar ingenting.
export async function countPlacesDerivedContent(client: PoolClient): Promise<Record<string, number>> {
  const one = async (sql: string) => (await client.query<{ n: number }>(sql)).rows[0].n
  return {
    // Sparade leads från en sökning: place_id (tillåtet) plus namn, adress, telefon och webbplats
    leadsWithPlaceId: await one('SELECT COUNT(*)::int AS n FROM lead_contacts WHERE place_id IS NOT NULL'),
    leadsWithPlacesAddressPhoneOrWebsite: await one(
      `SELECT COUNT(*)::int AS n FROM lead_contacts WHERE place_id IS NOT NULL AND (address <> '' OR phone <> '' OR website <> '')`
    ),
    leadsWithoutPlaceId: await one('SELECT COUNT(*)::int AS n FROM lead_contacts WHERE place_id IS NULL'),
    // Historik: kundens namn/webbplats kan vara inskrivna av användaren eller hämtade från en sökning
    generationsWithProspectData: await one(
      `SELECT COUNT(*)::int AS n FROM email_generations WHERE COALESCE(form_data->>'prospectName', '') <> '' OR COALESCE(form_data->>'prospectWebsite', '') <> ''`
    ),
  }
}
