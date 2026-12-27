import type { LeadSearchSummary } from '@/lib/leadSearches'
import { parseSizeFilter, parseSizeSort, sizeFilterLabel, sizeSortLabel } from '@/lib/leads/scbSize'

interface SearchHistoryProps {
  searches: LeadSearchSummary[]
  onOpen: (id: string) => void
  onDelete: (id: string) => void
  /** Sökningen som visas just nu (markeras) */
  currentId?: string | null
  busyId?: string | null
  /** Styrs från sidan (knappen "Sökhistorik"); utan värde öppnas och stängs rutan av användaren som tidigare */
  open?: boolean
  onToggle?: (open: boolean) => void
  /** Visa rutan med ett tomt tillstånd även utan sökningar (när användaren själv öppnat historiken) */
  showEmpty?: boolean
}

/** Visningsnamn för en sparad sökning: bransch och ort */
export const searchLabel = (s: LeadSearchSummary) => [s.params.leadIndustry, s.params.searchCity,
  s.params.sizeClass && s.params.sizeClass !== 'all' ? sizeFilterLabel(parseSizeFilter(s.params.sizeClass)) : '',
  s.params.sizeSort && s.params.sizeSort !== 'standard' ? sizeSortLabel(parseSizeSort(s.params.sizeSort)) : ''].filter(Boolean).join(' · ')

// Tidigare sökningar (28 dagar) i steget Hitta leads. Att öppna en sökning kostar inga krediter och gör inga nya anrop.
export default function SearchHistory({ searches, onOpen, onDelete, currentId, busyId, open, onToggle, showEmpty = false }: SearchHistoryProps) {
  if (!searches.length && !showEmpty) return null
  return (
    <details id="search-history" open={open} onToggle={e => onToggle?.(e.currentTarget.open)}
      className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white shadow-card p-4 sm:p-5">
      <summary className="cursor-pointer text-sm font-semibold text-slate-900">Tidigare sökningar ({searches.length})</summary>
      <p className="mt-1 text-xs text-slate-500">Sparas i 28 dagar (högst 20 sökningar). Att öppna en sökning kostar inga krediter.</p>
      {!searches.length && <p className="mt-3 text-sm text-slate-600">Inga sökningar de senaste 28 dagarna.</p>}
      <ul className="mt-3 space-y-2">
        {searches.map(s => {
          const label = searchLabel(s)
          return (
            <li key={s.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${s.id === currentId ? 'border-blue-200 bg-blue-50' : 'border-slate-200'}`}>
              <span className="min-w-0 text-slate-700">
                <span className="font-medium">{label || 'Sökning'}</span>
                <span className="text-slate-500"> – {s.count} hittade leads, {new Date(s.createdAt).toLocaleDateString('sv-SE')}</span>
              </span>
              <span className="flex gap-2">
                <button type="button" onClick={() => onOpen(s.id)} disabled={busyId === s.id}
                  aria-label={`Öppna sökningen ${label}`}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60">
                  Öppna
                </button>
                <button type="button" onClick={() => onDelete(s.id)} disabled={busyId === s.id}
                  aria-label={`Radera sökningen ${label}`}
                  className="rounded-lg border border-red-200 px-2.5 py-1 font-medium text-red-700 hover:bg-red-50 disabled:opacity-60">
                  Radera
                </button>
              </span>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
