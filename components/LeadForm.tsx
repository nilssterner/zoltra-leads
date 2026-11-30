'use client'
import { FormData, CTA, TONES, LENGTHS, LANGUAGES } from '@/lib/types'

interface LeadFormProps {
  formData: FormData
  onChange: (data: FormData) => void
  onSubmit: () => void
  onClear: () => void
  onLoadExample: () => void
  loading: boolean
  error: string | null
  submitLabel?: string
  /** Skrivskyddade uppgifter om det valda leadet, visas under rubriken Mottagare */
  recipientDetails?: React.ReactNode
}

const CTAS: CTA[] = ['Boka möte', 'Svara på mejlet', 'Besöka hemsida', 'Telefonsamtal']

// Etiketten kopplas till fältet med id (tipset via aria-describedby). En knappgrupp (group) namnges av etiketten.
function Field({ id, label, hint, group, children }: { id: string; label: string; hint?: string; group?: boolean; children: React.ReactNode }) {
  return (
    <div>
      {group ? (
        <div role="group" aria-labelledby={`${id}-label`}>
          <p id={`${id}-label`} className="block text-sm font-medium text-slate-800 mb-1.5">{label}</p>
          {children}
        </div>
      ) : (
        <>
          <label htmlFor={id} className="block text-sm font-medium text-slate-800 mb-1.5">{label}</label>
          {children}
        </>
      )}
      {hint && <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  )
}

const inputClass = "w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 bg-white text-slate-900 shadow-sm placeholder:text-slate-500 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition"
const textareaClass = inputClass + " resize-none"

export default function LeadForm({ formData, onChange, onSubmit, onClear, onLoadExample, loading, error, submitLabel = 'Generera mejlförslag', recipientDetails }: LeadFormProps) {
  const set = (key: keyof FormData) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    onChange({ ...formData, [key]: e.target.value })

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <button onClick={onLoadExample} type="button" className="flex-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors">
          Ladda demoexempel
        </button>
        <button onClick={onClear} type="button" className="flex-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors">
          Rensa
        </button>
      </div>

      <div className="rounded-lg border border-blue-100 bg-blue-50 p-3">
        <p className="text-xs font-medium text-blue-800">Din företagsinformation används automatiskt som kontext.</p>
        <p className="text-xs text-blue-700 mt-0.5">Fyll i vem mejlet ska gå till och välj tonläge.</p>
      </div>

      <section>
        <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">Mottagare</h3>
        <div className="space-y-3">
          {recipientDetails}
          <Field id="lead-prospect-name" label="Företagets namn *" hint="Fylls i automatiskt när du väljer ett lead">
            <input
              id="lead-prospect-name"
              aria-describedby="lead-prospect-name-hint"
              className={inputClass}
              value={formData.prospectName}
              onChange={set('prospectName')}
              placeholder="t.ex. Johanssons Bygg AB"
            />
          </Field>
          <Field id="lead-prospect-email" label="E-postadress" hint="Valfritt. Zoltra skickar inget automatiskt.">
            <input id="lead-prospect-email" aria-describedby="lead-prospect-email-hint" className={inputClass} type="email" value={formData.prospectEmail} onChange={set('prospectEmail')} placeholder="kontakt@foretag.se" />
          </Field>
          <Field id="lead-prospect-website" label="Hemsida">
            <input id="lead-prospect-website" className={inputClass} value={formData.prospectWebsite} onChange={set('prospectWebsite')} placeholder="https://..." />
          </Field>
          <Field id="lead-prospect-industry" label="Bransch eller typ av verksamhet">
            <input id="lead-prospect-industry" className={inputClass} value={formData.prospectIndustry} onChange={set('prospectIndustry')} placeholder="t.ex. byggföretag, webbyrå, restaurang…" />
          </Field>
          <Field id="lead-prospect-problem" label="Varför kontaktar du dem? (valfritt)" hint="Ju mer specifikt, desto mer relevant mejl. Texten skickas till AI-tjänsten – klistra inte in uppgifter från SCB:s register om mottagaren.">
            <textarea
              id="lead-prospect-problem"
              aria-describedby="lead-prospect-problem-hint"
              className={textareaClass}
              rows={3}
              value={formData.prospectProblem}
              onChange={set('prospectProblem')}
              placeholder="t.ex. De verkar växa snabbt och kan behöva hjälp med administration…"
            />
          </Field>
        </div>
      </section>

      <section>
        <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">Mejlinställningar</h3>
        <div className="space-y-3">
          <Field id="lead-tone" label="Ton" group>
            <div className="flex flex-wrap gap-2">
              {TONES.map(t => (
                <button key={t} type="button" aria-pressed={formData.tone === t} onClick={() => onChange({ ...formData, tone: t })}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${formData.tone === t ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400 hover:bg-slate-50'}`}>
                  {t}
                </button>
              ))}
            </div>
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field id="lead-length" label="Längd" group>
              <div className="flex gap-2">
                {LENGTHS.map(l => (
                  <button key={l} type="button" aria-pressed={formData.length === l} onClick={() => onChange({ ...formData, length: l })}
                    className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${formData.length === l ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400 hover:bg-slate-50'}`}>
                    {l}
                  </button>
                ))}
              </div>
            </Field>
            <Field id="lead-language" label="Språk" group>
              <div className="flex gap-2">
                {LANGUAGES.map(l => (
                  <button key={l} type="button" aria-pressed={formData.language === l} onClick={() => onChange({ ...formData, language: l })}
                    className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${formData.language === l ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:border-slate-400 hover:bg-slate-50'}`}>
                    {l}
                  </button>
                ))}
              </div>
            </Field>
          </div>
          <Field id="lead-cta" label="Vad vill du att de ska göra?">
            <select id="lead-cta" className={inputClass} value={formData.cta} onChange={set('cta')}>
              {CTAS.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
        </div>
      </section>

      {error && (
        <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={onSubmit}
        disabled={loading}
        className="w-full py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2"
      >
        {loading ? (
          <>
            <svg aria-hidden="true" className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
            </svg>
            Genererar mejlförslag...
          </>
        ) : submitLabel}
      </button>

      <p className="text-center text-xs text-slate-500">
        Läs alltid igenom och anpassa mejlet innan du skickar det.
      </p>
    </div>
  )
}
