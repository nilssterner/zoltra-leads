// Storleksklass (anstKl) i SCB:s företagsregister, kontrollerad mot SCB:s kodtabell anstklkoder och
// variabelbeskrivningen för API:t (2026-11-10): 0 = uppgift saknas, 1 = 0 anställda, 2 = 1–4, 3 = 5–9, 4 = 10–19,
// 5 = 20–49, 6 = 50–99 … 16 = 10 000 eller fler. Värdet gäller arbetsstället och uppdateras årligen för
// företag med flera arbetsställen – det kan alltså vara inaktuellt.

export type SizeFilter = 'all' | '0' | '1-9' | '10-49' | '50+'

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Storleksvalen i SCB-sökningen. "Uppgift saknas" (kod 0) ingår bara i "Alla storlekar". */
export const SIZE_FILTERS: { id: SizeFilter; label: string; codes: readonly number[] | null }[] = [
  { id: 'all', label: 'Alla storlekar', codes: null },
  { id: '0', label: '0 anställda', codes: [1] },
  { id: '1-9', label: '1–9 anställda', codes: [2, 3] },
  { id: '10-49', label: '10–49 anställda', codes: [4, 5] },
  { id: '50+', label: '50+ anställda', codes: range(6, 16) },
]

export const DEFAULT_SIZE_FILTER: SizeFilter = 'all'

/** Okända värden blir "Alla storlekar" (ingen filtrering). */
export function parseSizeFilter(value: unknown): SizeFilter {
  return SIZE_FILTERS.find(f => f.id === value)?.id ?? DEFAULT_SIZE_FILTER
}

export const sizeFilterLabel = (filter: SizeFilter) => SIZE_FILTERS.find(f => f.id === filter)!.label

/** Storleksklassen som tal, eller null om den saknas eller inte är en känd kod. Kod 0 betyder "uppgift saknas". */
function sizeCode(anstKl: unknown): number | null {
  const code = typeof anstKl === 'number' ? anstKl : typeof anstKl === 'string' && /^\d+$/.test(anstKl.trim()) ? Number(anstKl) : NaN
  return Number.isInteger(code) && code >= 1 && code <= 16 ? code : null
}

export function matchesSizeFilter(anstKl: unknown, filter: SizeFilter): boolean {
  const codes = SIZE_FILTERS.find(f => f.id === filter)?.codes
  if (!codes) return true
  const code = sizeCode(anstKl)
  return code !== null && codes.includes(code)
}

/** Sorteringsgrupp: 0 = 1–49 anställda, 1 = 50+, 2 = 0 anställda, 3 = okänd storlek. */
export function sizeGroup(anstKl: unknown): number {
  const code = sizeCode(anstKl)
  if (code === null) return 3
  if (code === 1) return 2
  return code <= 5 ? 0 : 1
}

/** Storleksklassen för sortering inom en grupp (större först); okänd storlek blir 0. */
export const sizeRank = (anstKl: unknown) => sizeCode(anstKl) ?? 0

/** Sorteringsval i SCB-sökningen. Standard är den tidigare ordningen; de andra sorterar på arbetsställets storleksklass. */
export type SizeSort = 'standard' | 'small' | 'large'

export const SIZE_SORTS: { id: SizeSort; label: string }[] = [
  { id: 'standard', label: 'Standard' },
  { id: 'small', label: 'Mindre arbetsställen först' },
  { id: 'large', label: 'Större arbetsställen först' },
]

export const DEFAULT_SIZE_SORT: SizeSort = 'standard'

/** Okända värden blir Standard. */
export function parseSizeSort(value: unknown): SizeSort {
  return SIZE_SORTS.find(s => s.id === value)?.id ?? DEFAULT_SIZE_SORT
}

export const sizeSortLabel = (sort: SizeSort) => SIZE_SORTS.find(s => s.id === sort)!.label

/** Sorteringstexten ovanför resultatet för ett eget val, eller null för Standard (källans egen text gäller). */
export function sizeSortResultLabel(sort: SizeSort): string | null {
  if (sort === 'standard') return null
  return sort === 'small'
    ? 'Sorterade efter närmaste kommun, sedan mindre arbetsställen först, därefter 0 anställda och okänd storlek sist'
    : 'Sorterade efter närmaste kommun, sedan större arbetsställen först och okänd storlek sist'
}

/**
 * Storleksordning för "mindre" eller "större först". Okänd storlek hamnar sist i båda. I "mindre först" kommer
 * arbetsställen med minst en anställd (1–4, 5–9 … 50+) före 0 anställda, som visas efter dem men före okänd storlek.
 */
export function compareSize(a: unknown, b: unknown, sort: 'small' | 'large'): number {
  const ca = sizeCode(a)
  const cb = sizeCode(b)
  if (ca === null || cb === null) return (ca === null ? 1 : 0) - (cb === null ? 1 : 0)
  if (sort === 'large') return cb - ca
  return (ca === 1 ? 1 : 0) - (cb === 1 ? 1 : 0) || ca - cb
}
