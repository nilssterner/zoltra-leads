'use client'
import { useRef, useState } from 'react'
import { useDialogFocus } from '@/components/useDialogFocus'
import { PLANS } from '@/lib/plans'
import { priceInclVat, vatAmount, formatSek, introPrice, INTRO_OFFER, INTRO_OFFER_LAST_DAY } from '@/lib/pricing'

// Val före Stripe Checkout: bekräftelse att köpet görs för ett företag (endast B2B), abonnemangsvillkor och
// samtycke till att tjänsten börjar direkt. Servern kräver samma bekräftelse.

interface CheckoutPanelProps {
  planId: 'pro' | 'pro_max'
  /** Kontot får introduktionspriset (servern avgör slutligt när Checkout skapas) */
  intro?: boolean
  /** Servern meddelade att priset har ändrats (t.ex. kampanjen tog slut medan rutan var öppen) */
  onOfferChange?: () => void
  onClose: () => void
}

export default function CheckoutPanel({ planId, intro: introOffered, onOfferChange, onClose }: CheckoutPanelProps) {
  const plan = PLANS[planId]
  // Priset som visas och skickas till servern; uppdateras om servern meddelar att det har ändrats
  const [intro, setIntro] = useState(Boolean(introOffered))
  const [notice, setNotice] = useState('')
  const [isBusiness, setIsBusiness] = useState(false)
  const [acceptTerms, setAcceptTerms] = useState(false)
  const [immediateStart, setImmediateStart] = useState(false)
  const [state, setState] = useState<{ loading: boolean; redirecting?: boolean; error: string }>({ loading: false, error: '' })

  const dialogRef = useRef<HTMLFormElement>(null)
  useDialogFocus(dialogRef, onClose)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (state.loading || state.redirecting) return // inga dubbla klick
    setState({ loading: true, error: '' })
    setNotice('')
    const res = await fetch('/api/billing/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planId, customerType: isBusiness ? 'foretag' : null, acceptTerms, immediateStartConsent: immediateStart, expectIntro: intro }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({})) ?? {}
    // Priset har ändrats: visa det nya priset och låt kunden bekräfta igen innan Checkout öppnas
    if (res?.status === 409 && data.code === 'price_changed') {
      setIntro(Boolean(data.introOffer))
      setNotice(data.error ?? 'Priset har ändrats. Kontrollera priset och fortsätt.')
      setState({ loading: false, error: '' })
      onOfferChange?.()
      return
    }
    if (!res?.ok || !data.url) {
      setState({ loading: false, error: data.error ?? 'Kunde inte starta betalningen. Försök igen om en stund.' })
      return
    }
    setState({ loading: false, redirecting: true, error: '' })
    window.location.href = data.url
  }

  // Priserna i planen är exklusive moms; Stripe lägger på 25 % svensk moms
  const excl = `${formatSek(plan.price)} kr`
  const vat = `${formatSek(vatAmount(plan.price))} kr`
  const total = `${formatSek(priceInclVat(plan.price))} kr`
  const introExcl = `${formatSek(introPrice(plan.price))} kr`
  const introTotal = `${formatSek(priceInclVat(introPrice(plan.price)))} kr`

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <form ref={dialogRef} role="dialog" aria-modal="true" tabIndex={-1} aria-labelledby="checkout-title" onSubmit={handleSubmit} className="focus:outline-none w-full max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-2xl shadow-lg px-6 py-6 space-y-4">
        <div>
          <h2 id="checkout-title" className="text-lg font-bold text-slate-900">Teckna {plan.name}</h2>
          {intro ? (
            // Introduktionspris: exklusive moms, med beloppet inklusive moms som kunden betalar
            <>
              <dl className="mt-3 text-sm text-slate-700 space-y-1">
                <div className="flex justify-between font-semibold text-accent-700"><dt>Introduktionspris exkl. moms, de {INTRO_OFFER.months} första månaderna (−{INTRO_OFFER.percentOff} %)</dt><dd className="whitespace-nowrap pl-2">{introExcl}/mån</dd></div>
                <div className="flex justify-between border-t border-slate-100 pt-1"><dt>Ordinarie pris exkl. moms därefter</dt><dd className="whitespace-nowrap pl-2">{excl}/mån</dd></div>
              </dl>
              <p className="text-xs text-slate-600 mt-2">
                Priserna är exklusive 25 % moms. Du betalar {introTotal}/mån inklusive moms de {INTRO_OFFER.months} första kalendermånaderna från abonnemangsstart. Därefter gäller ordinarie pris, {total}/mån inklusive moms, automatiskt. Rabatten visas också i Stripes betalningsformulär. Erbjudandet gäller köp som slutförs senast {INTRO_OFFER_LAST_DAY}.
              </p>
            </>
          ) : (
            <dl className="mt-3 text-sm text-slate-700 space-y-1">
              <div className="flex justify-between"><dt>Pris exkl. moms</dt><dd>{excl}/mån</dd></div>
              <div className="flex justify-between"><dt>Moms 25 %</dt><dd>{vat}/mån</dd></div>
              <div className="flex justify-between font-semibold text-slate-900 border-t border-slate-100 pt-1"><dt>Att betala per månad</dt><dd>{total}</dd></div>
            </dl>
          )}
          <p className="text-xs text-slate-500 mt-2">
            Abonnemanget börjar gälla och {plan.limits.credits.toLocaleString('sv-SE')} krediter blir tillgängliga när betalningen är bekräftad. Det förnyas automatiskt varje månad tills du säger upp det, och du kan säga upp det när som helst under Konto.
          </p>
        </div>

        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={isBusiness} onChange={e => setIsBusiness(e.target.checked)} required />
          <span>Jag köper för ett svenskt företag (till exempel aktiebolag, handelsbolag eller enskild firma) i dess verksamhet. Zoltra Leads säljs inte till privatpersoner eller utländska företag. Företagsnamn, faktureringsadress och eventuellt momsregistreringsnummer anger du i Stripes betalningsformulär.</span>
        </label>

        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={acceptTerms} onChange={e => setAcceptTerms(e.target.checked)} required />
          <span>Jag godkänner <a href="/abonnemangsvillkor" target="_blank" rel="noreferrer" className="text-blue-700 underline">abonnemangsvillkoren</a>.</span>
        </label>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={immediateStart} onChange={e => setImmediateStart(e.target.checked)} required />
          <span>Jag vill att abonnemanget och krediterna börjar gälla direkt när betalningen är genomförd.</span>
        </label>

        {notice && <p role="status" className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{notice}</p>}
        {state.error && <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{state.error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50 transition-colors">Avbryt</button>
          <button type="submit" disabled={state.loading || state.redirecting} className="flex-1 py-2.5 rounded-xl bg-slate-900 text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-60 transition-colors">
            {state.loading || state.redirecting ? 'Öppnar betalning…' : `Gå till betalning – ${intro ? introTotal : total}/mån inkl. moms`}
          </button>
        </div>
        <p className="text-xs text-slate-500">Betalningen sker hos Stripe. Planen aktiveras när betalningen är bekräftad.</p>
      </form>
    </div>
  )
}
