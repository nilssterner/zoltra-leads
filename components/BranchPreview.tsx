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
  // Stavfel med förslag visas som en neutral fråga, inte som fel; användaren bekräftar med en knapp
  const typos = onAcceptSuggestion ? unresolved.filter(t => t.suggestions?.length) : []
  // Breda och tvetydiga ord med valbara branscher ("metallbearbetning") förklaras neutralt; användaren markerar själv
  const choices = terms.filter(t => (t.status === 'ambiguous' || t.status === 'broad') && t.codes.length > 0)
  const other = unresolved.filter(t => !typos.includes(t) && !choices.includes(t))
  const anySelected = branches.some(b => !excluded.has(b.kod))
  return (
    <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      {branches.length ? (
        <>
          <p className="text-xs font-medium text-slate-700 mb-1.5">
            {anySelected ? 'Branscher som används i SCB:s register – bocka ur de som inte passar:' : 'Branscher i SCB:s register – markera de som passar:'}
          </p>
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
      ) : !typos.length && (
        <p className="text-xs text-amber-700">Ingen bransch i SCB:s register matchar. Prova ett annat ord, t.ex. &quot;restaurang&quot; eller &quot;bageri&quot;.</p>
      )}
      {choices.map(t => (
        <p key={t.term} className="mt-2 text-xs text-slate-700">
          {t.term.charAt(0).toLocaleUpperCase('sv-SE') + t.term.slice(1)} omfattar flera branscher. Markera de verksamheter du vill hitta.
        </p>
      ))}
      {typos.map((t, i) => (
        <div key={t.term} className={`${branches.length || i > 0 ? 'mt-3' : ''} rounded-lg border border-slate-200 bg-white p-3`}>
          <p className="text-xs text-slate-700">Menade du {t.suggestions!.join(' eller ')}?</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {t.suggestions!.map(s => (
              <button
                key={s} type="button" onClick={() => onAcceptSuggestion!(t.term, s)}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                Använd {s}
              </button>
            ))}
          </div>
        </div>
      ))}
      {unresolved.length > 0 && (other.length > 0 || anySelected) && (
        <div className={branches.length || typos.length ? 'mt-3 border-t border-slate-200 pt-3' : 'mt-2'}>
          {other.length > 0 && (
            <>
              <p className="text-xs font-medium text-amber-800 mb-1">Det här ingår inte i sökningen:</p>
              <ul className="space-y-1">
                {other.map(t => (
                  <li key={t.term} className="text-xs text-slate-700">
                    <span className="font-medium">&quot;{t.term}&quot;</span> – {t.note}
                  </li>
                ))}
              </ul>
            </>
          )}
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
