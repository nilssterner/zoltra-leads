'use client'
import { useEffect, useState } from 'react'
import { PLANS } from '@/lib/plans'
import { priceExclVat, vatIncluded, formatSek } from '@/lib/pricing'

// Val före Stripe Checkout: kundtyp, abonnemangsvillkor och samtycke till att tjänsten börjar direkt.
// Texten om ångerrätt hänvisar till villkoren och är underlag för juridisk granskning.

interface CheckoutPanelProps {
  planId: 'pro' | 'pro_max'
  onClose: () => void
}

export default function CheckoutPanel({ planId, onClose }: CheckoutPanelProps) {
  const plan = PLANS[planId]
  const [customerType, setCustomerType] = useState<'konsument' | 'foretag' | null>(null)
  const [acceptTerms, setAcceptTerms] = useState(false)
  const [immediateStart, setImmediateStart] = useState(false)
  const [state, setState] = useState<{ loading: boolean; redirecting?: boolean; error: string }>({ loading: false, error: '' })

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [onClose])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (state.loading || state.redirecting) return // inga dubbla klick
    setState({ loading: true, error: '' })
    const res = await fetch('/api/billing/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planId, customerType, acceptTerms, immediateStartConsent: immediateStart }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({})) ?? {}
    if (!res?.ok || !data.url) {
      setState({ loading: false, error: data.error ?? 'Kunde inte starta betalningen. Försök igen om en stund.' })
      return
    }
    setState({ loading: false, redirecting: true, error: '' })
    window.location.href = data.url
  }

  const total = `${formatSek(plan.price)} kr`
  const excl = `${formatSek(priceExclVat(plan.price))} kr`
  const vat = `${formatSek(vatIncluded(plan.price))} kr`

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <form role="dialog" aria-modal="true" aria-labelledby="checkout-title" onSubmit={handleSubmit} className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-2xl shadow-lg px-6 py-6 space-y-4">
        <div>
          <h2 id="checkout-title" className="text-lg font-bold text-slate-900">Teckna {plan.name}</h2>
          <dl className="mt-3 text-sm text-slate-700 space-y-1">
            <div className="flex justify-between"><dt>Pris exkl. moms</dt><dd>{excl}/mån</dd></div>
            <div className="flex justify-between"><dt>Moms 25 %</dt><dd>{vat}/mån</dd></div>
            <div className="flex justify-between font-semibold text-slate-900 border-t border-slate-100 pt-1"><dt>Att betala per månad</dt><dd>{total}</dd></div>
          </dl>
          <p className="text-xs text-slate-500 mt-2">
            Abonnemanget börjar gälla och {plan.limits.credits.toLocaleString('sv-SE')} krediter blir tillgängliga när betalningen är bekräftad. Det förnyas automatiskt varje månad tills du säger upp det, och du kan säga upp det när som helst under Konto.
          </p>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-xs font-medium text-slate-700 mb-1">Jag köper som</legend>
          {([['konsument', 'Privatperson'], ['foretag', 'Företag']] as const).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2 text-sm text-slate-700">
              <input type="radio" name="customerType" value={value} checked={customerType === value} onChange={() => setCustomerType(value)} required />
              {label}
            </label>
          ))}
        </fieldset>

        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={acceptTerms} onChange={e => setAcceptTerms(e.target.checked)} required />
          <span>Jag godkänner <a href="/abonnemangsvillkor" target="_blank" rel="noreferrer" className="text-blue-700 underline">abonnemangsvillkoren</a>.</span>
        </label>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={immediateStart} onChange={e => setImmediateStart(e.target.checked)} required />
          <span>Jag vill att abonnemanget och krediterna börjar gälla direkt när betalningen är genomförd.</span>
        </label>
        {customerType === 'konsument' && (
          <p className="text-xs text-slate-500">Som privatperson har du ångerrätt enligt abonnemangsvillkoren.</p>
        )}

        {state.error && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{state.error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50 transition-colors">Avbryt</button>
          <button type="submit" disabled={state.loading || state.redirecting} className="flex-1 py-2.5 rounded-xl bg-slate-900 text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-60 transition-colors">
            {state.loading || state.redirecting ? 'Öppnar betalning…' : `Gå till betalning – ${total}/mån`}
          </button>
        </div>
        <p className="text-xs text-slate-400">Betalningen sker hos Stripe. Planen aktiveras när betalningen är bekräftad.</p>
      </form>
    </div>
  )
}
