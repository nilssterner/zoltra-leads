// Radering av en sparad sökning från gränssnittet. Anropas först när användaren bekräftat i dialogen.
// Vid lyckad radering tas sökningen bort ur listan, och om den är den som visas just nu töms även resultaten.
// Vid fel lämnas både listan och de visade resultaten orörda och ett felmeddelande returneras.

export interface SearchDeletionView {
  /** Sökningen som visas just nu, läst efter svaret (användaren kan ha öppnat en annan under tiden) */
  currentSearchId: () => string | null
  removeFromHistory: (id: string) => void
  clearDisplayedSearch: () => void
}

type Fetcher = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status'>>

/** Raderar sökningen och uppdaterar vyn. Returnerar null vid lyckad radering, annars ett felmeddelande. */
export async function deleteSavedSearch(id: string, view: SearchDeletionView, fetcher: Fetcher = fetch): Promise<string | null> {
  const res = await fetcher(`/api/searches/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null)
  if (!res) return 'Sökningen kunde inte raderas. Kontrollera internetanslutningen och försök igen.'
  if (res.status === 401) return 'Du behöver logga in igen för att radera sökningen.'
  // 404: sökningen finns inte längre (redan raderad eller äldre än 30 dagar) – lika borta som efter en radering
  if (!res.ok && res.status !== 404) return 'Sökningen kunde inte raderas just nu. Försök igen om en stund.'
  view.removeFromHistory(id)
  if (view.currentSearchId() === id) view.clearDisplayedSearch()
  return null
}
