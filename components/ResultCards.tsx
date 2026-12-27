'use client'
import { useState } from 'react'
import { GenerateResponse } from '@/lib/types'
import CopyButton from './CopyButton'

export interface EmailDraft {
  subject: string
  body: string
}

interface ResultCardsProps {
  result: GenerateResponse
  onExport: (selected: EmailDraft | null) => void
  onRegenerate?: () => void
  /** Anledning till att nya förslag inte kan skapas just nu (t.ex. slut på kvot) */
  regenerateDisabledReason?: string | null
  onSelectionChange?: (draft: EmailDraft | null) => void
  /** Tidigare sparat val (från historiken) */
  initialSelection?: { index: number; subject: string; body: string } | null
  /** Sparar valt/redigerat förslag i historiken. Saknas om inget kan sparas (t.ex. utloggad). */
  onSave?: (index: number, draft: EmailDraft) => Promise<boolean>
}

function Card({ title, children, copyText }: { title: string; children: React.ReactNode; copyText: string }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-card overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 bg-slate-50">
        <h3 className="text-sm font-semibold text-slate-700">{title}</h3>
        <CopyButton text={copyText} />
      </div>
      <div className="px-4 py-4">{children}</div>
    </div>
  )
}

const fullEmail = (d: EmailDraft) => `Ämne: ${d.subject}\n\n${d.body}`
const inputClass = 'w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-900 shadow-sm placeholder:text-slate-500 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition'

export default function ResultCards({ result, onExport, onRegenerate, regenerateDisabledReason, onSelectionChange, initialSelection, onSave }: ResultCardsProps) {
  // Äldre historik saknar ämnesrad per förslag – då används subjectLines i samma ordning
  const [drafts, setDrafts] = useState<EmailDraft[]>(() =>
    result.emails.map((e, i) => (initialSelection?.index === i
      ? { subject: initialSelection.subject, body: initialSelection.body }
      : { subject: e.subject ?? result.subjectLines?.[i] ?? '', body: e.body }))
  )
  const [selected, setSelected] = useState<number | null>(initialSelection?.index ?? null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>(initialSelection ? 'saved' : 'idle')

  const save = async () => {
    if (selected === null || !onSave) return
    setSaveState('saving')
    setSaveState(await onSave(selected, drafts[selected]) ? 'saved' : 'error')
  }

  const select = (i: number) => {
    setSelected(i)
    setSaveState('idle')
    onSelectionChange?.(drafts[i])
  }

  const edit = (i: number, field: keyof EmailDraft, value: string) => {
    const next = drafts.map((d, idx) => (idx === i ? { ...d, [field]: value } : d))
    setDrafts(next)
    setSaveState('idle')
    if (selected === i) onSelectionChange?.(next[i])
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Mejlförslag</h2>
          <p className="text-xs text-slate-600">Skrivna med AI. Läs igenom och anpassa innan du skickar – du ansvarar för det du skickar.</p>
        </div>
        <div className="flex items-center gap-2">
          {onRegenerate && (
            <button
              onClick={onRegenerate}
              disabled={Boolean(regenerateDisabledReason)}
              title={regenerateDisabledReason ?? 'Skapar 3 nya förslag med samma inställningar. Kostar 1 kredit.'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              3 nya förslag (1 kredit)
            </button>
          )}
          <button
            onClick={() => onExport(selected === null ? null : drafts[selected])}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
            </svg>
            Exportera .txt
          </button>
        </div>
      </div>

      {regenerateDisabledReason && (
        <p className="text-xs text-slate-500">{regenerateDisabledReason}</p>
      )}

      <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-800">
        Läs igenom och anpassa texten innan du använder den. Zoltra skickar inget automatiskt, du kopierar och skickar mejlet själv.
      </div>

      <Card title="Kundanalys" copyText={result.customerAnalysis}>
        <p className="text-sm text-slate-700 leading-relaxed">{result.customerAnalysis}</p>
      </Card>

      {result.emails.map((email, i) => {
        const draft = drafts[i]
        const isSelected = selected === i
        return (
          <div key={i} className={`bg-white rounded-xl border overflow-hidden ${isSelected ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200'}`}>
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100 bg-slate-50">
              <h3 className="text-sm font-semibold text-slate-700">Förslag {i + 1}: {email.title}</h3>
              <div className="flex items-center gap-2">
                <CopyButton text={fullEmail(draft)} />
                {isSelected ? (
                  <span className="px-2.5 py-1 text-xs font-semibold rounded-md bg-slate-900 text-white">Valt</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => select(i)}
                    className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 transition-colors"
                  >
                    Välj och redigera
                  </button>
                )}
              </div>
            </div>
            <div className="px-4 py-4 space-y-3">
              {isSelected ? (
                <>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor={`draft-${i}-subject`} className="text-xs font-medium text-slate-700">Ämnesrad</label>
                      <CopyButton text={draft.subject} />
                    </div>
                    <input id={`draft-${i}-subject`} className={inputClass} value={draft.subject} onChange={e => edit(i, 'subject', e.target.value)} />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label htmlFor={`draft-${i}-body`} className="text-xs font-medium text-slate-700">Mejltext</label>
                      <CopyButton text={draft.body} />
                    </div>
                    <textarea id={`draft-${i}-body`} className={inputClass + ' resize-y'} rows={10} value={draft.body} onChange={e => edit(i, 'body', e.target.value)} />
                  </div>
                  {onSave && (
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={save}
                        disabled={saveState === 'saving' || saveState === 'saved'}
                        className="px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 transition-colors disabled:opacity-60"
                      >
                        {saveState === 'saved' ? 'Sparat' : saveState === 'saving' ? 'Sparar…' : 'Spara mejl (gratis)'}
                      </button>
                      {saveState === 'error' && <span className="text-xs text-red-600">Kunde inte spara. Försök igen.</span>}
                      {saveState === 'saved' && <span className="text-xs text-slate-500">Finns i din historik.</span>}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="text-sm text-slate-700"><span className="text-slate-500">Ämne:</span> <span className="font-medium">{draft.subject}</span></p>
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{draft.body}</p>
                </>
              )}
            </div>
          </div>
        )
      })}

      <Card title="LinkedIn-meddelande" copyText={result.linkedinMessage}>
        <p className="text-sm text-slate-700 leading-relaxed">{result.linkedinMessage}</p>
      </Card>

      <Card title="Uppföljningsmejl" copyText={result.followUpEmail}>
        <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{result.followUpEmail}</p>
      </Card>
    </div>
  )
}
