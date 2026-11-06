// Borttagning av ett sparat lead i pipelinen. Anropas först när användaren bekräftat i dialogen.
// Returnerar null när leadet är borttaget (även om det redan var borttaget, 404), annars ett felmeddelande.

type Fetcher = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status'>>

export async function deleteSavedLead(id: string, fetcher: Fetcher = fetch): Promise<string | null> {
  const res = await fetcher(`/api/leads/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null)
  if (!res) return 'Leadet kunde inte tas bort. Kontrollera internetanslutningen och försök igen.'
  if (res.status === 401) return 'Du behöver logga in igen för att ta bort leadet.'
  if (!res.ok && res.status !== 404) return 'Leadet kunde inte tas bort just nu. Försök igen om en stund.'
  return null
}
