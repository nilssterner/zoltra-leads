// Sparar en status per lead automatiskt. Högst ett anrop per lead åt gången: ändras statusen medan ett anrop pågår
// sparas den senaste valda statusen direkt efteråt. Ett äldre svar kan därför aldrig skriva över ett nyare val –
// varken i gränssnittet eller i databasen. Misslyckas sparandet visas den senast sparade statusen igen.

export type SaveState = 'saving' | 'saved' | 'error' | null

interface Callbacks<S, R> {
  onState: (id: string, state: SaveState) => void
  /** Den senast sparade statusen ska visas igen (sparandet misslyckades) */
  onRestore: (id: string, status: S) => void
  onSaved?: (id: string, result: R) => void
}

export function createStatusSaver<S, R>(put: (id: string, status: S) => Promise<R | null>, cb: Callbacks<S, R>) {
  const saved = new Map<string, S>()
  const inFlight = new Set<string>()
  const pending = new Map<string, S>()

  const run = async (id: string, status: S): Promise<void> => {
    inFlight.add(id)
    cb.onState(id, 'saving')
    const result = await put(id, status).catch(() => null)
    inFlight.delete(id)
    if (result != null) {
      saved.set(id, status)
      cb.onSaved?.(id, result)
    }
    const next = pending.get(id)
    pending.delete(id)
    // Ett nyare val gjordes under anropet: spara det (även efter ett misslyckat anrop, som ett nytt försök)
    if (next !== undefined && next !== saved.get(id)) return run(id, next)
    if (result != null) return cb.onState(id, 'saved')
    if (next !== undefined) return cb.onState(id, null) // tillbaka till det sparade värdet – inget ändrat
    cb.onRestore(id, saved.get(id) as S)
    cb.onState(id, 'error')
  }

  return {
    /** Status som finns sparad i databasen (vid inläsning) */
    init(id: string, status: S) { saved.set(id, status) },
    change(id: string, status: S): Promise<void> {
      if (inFlight.has(id)) { pending.set(id, status); return Promise.resolve() }
      return run(id, status)
    },
  }
}
