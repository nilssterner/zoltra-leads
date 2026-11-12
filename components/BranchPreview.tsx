import type { TermInterpretation } from '@/lib/leads/scb'

export type Branch = { kod: string; namn: string; optional?: boolean }

/**
 * Sökord som inte blir en bransch i sökningen: ord utan träff, för breda ord, arbetsplatstyper ("kontor") och
 * tvetydiga ord där användaren inte valt något av förslagen.
 */
export function unresolvedTerms(terms: TermInterpretation[] | null | undefined, excluded: ReadonlySet<string>): TermInterpretation[] {
  return (terms ?? []).filter(t => t.status !== 'matched' && t.status !== 'text' && !t.codes.some(kod => !excluded.has(kod)))
}

interface Props {
  branches: Branch[]
  terms: TermInterpretation[]
  excluded: ReadonlySet<string>
  onToggle: (kod: string, checked: boolean) => void
  confirmPartial: boolean
  onConfirmPartial: (checked: boolean) => void
  /** Användaren bekräftar ett stavningsförslag: sökordet byts mot förslaget */
  onAcceptSuggestion?: (term: string, suggestion: string) => void
}

// Förhandsvisning av SCB-branscherna före sökningen (kostar inga krediter)
export default function BranchPreview({ branches, terms, excluded, onToggle, confirmPartial, onConfirmPartial, onAcceptSuggestion }: Props) {
  const unresolved = unresolvedTerms(terms, excluded)
  const anySelected = branches.some(b => !excluded.has(b.kod))
  return (
    <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      {branches.length ? (
        <>
          <p className="text-xs font-medium text-slate-700 mb-1.5">Branscher som används i SCB:s register – bocka ur de som inte passar:</p>
          <ul className="space-y-1">
            {branches.map(b => (
              <li key={b.kod}>
                <label className="flex items-start gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox" className="mt-0.5"
                    checked={!excluded.has(b.kod)}
                    onChange={e => onToggle(b.kod, e.target.checked)}
                  />
                  <span>{b.namn} <span className="text-slate-500">(SNI {b.kod}{b.optional ? ', möjlig bransch' : ''})</span></span>
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-xs text-amber-700">Ingen bransch i SCB:s register matchar. Prova ett annat ord, t.ex. &quot;restaurang&quot; eller &quot;bageri&quot;.</p>
      )}
      {unresolved.length > 0 && (
        <div className={branches.length ? 'mt-3 border-t border-slate-200 pt-3' : 'mt-2'}>
          <p className="text-xs font-medium text-amber-800 mb-1">Det här ingår inte i sökningen:</p>
          <ul className="space-y-1">
            {unresolved.map(t => (
              <li key={t.term} className="text-xs text-slate-700">
                <span className="font-medium">&quot;{t.term}&quot;</span> – {t.note}
                {onAcceptSuggestion && t.suggestions?.map(s => (
                  <button
                    key={s} type="button" onClick={() => onAcceptSuggestion(t.term, s)}
                    className="ml-2 rounded-md border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-800 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    Ja, sök på {s}
                  </button>
                ))}
              </li>
            ))}
          </ul>
          {anySelected && (
            <label className="mt-2 flex items-start gap-2 text-xs font-medium text-slate-800">
              <input type="checkbox" className="mt-0.5" checked={confirmPartial} onChange={e => onConfirmPartial(e.target.checked)} />
              <span>Sök ändå, bara på de valda branscherna</span>
            </label>
          )}
        </div>
      )}
    </div>
  )
}
