'use client'
import { useCallback, useEffect, useState } from 'react'
import HeaderQuota from '@/components/HeaderQuota'
import { PLANS, PlanId } from '@/lib/plans'
import { formatSek, introPrice } from '@/lib/pricing'
import { UserQuota } from '@/lib/quota'
import { BillingStatus, fetchBillingStatus } from '@/lib/billing/types'

// Abonnemangssidan: tydlig överblick i Zoltra. Själva ändringen (byte, uppsägning, betalning) sker i Stripes
// säkra kundportal. Planen och krediterna bestäms alltid av servern utifrån verifierade Stripe-händelser.

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long', year: 'numeric' }) : '')

type Action = 'change' | 'cancel' | 'manage'

export default function AbonnemangPage() {
  const [billing, setBilling] = useState<BillingStatus | null>(null)
  const [quota, setQuota] = useState<UserQuota | null>(null)
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<Action | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    const [status, q] = await Promise.all([
      fetchBillingStatus(),
      fetch('/api/quota', { cache: 'no-store' }).then(r => r.json()).catch(() => null),
    ])
    setBilling(status)
    setLoggedIn(Boolean(status.subscription))
    setQuota(status.subscription && q?.quota ? q.quota : null)
    return status
  }, [])

  useEffect(() => {
    const updated = new URLSearchParams(window.location.search).has('uppdaterad')
    if (updated) {
      window.history.replaceState(null, '', '/abonnemang')
      setNotice('Ändringen bekräftas av Stripe. Sidan uppdateras automatiskt.')
    }
    // Hämta missade Stripe-händelser och sedan aktuell status (idempotent på servern)
    const refresh = () => fetch('/api/billing/sync', { method: 'POST' }).catch(() => null).then(load)
    refresh()
    if (!updated) return
    let tries = 0
    const timer = setInterval(async () => {
      tries++
      await refresh()
      if (tries >= 3) { clearInterval(timer); setNotice('') }
    }, 5000)
    return () => clearInterval(timer)
  }, [load])

  const open = async (action: Action) => {
    if (busy) return
    setBusy(action)
    setError('')
    const res = await fetch('/api/billing/portal', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({})) ?? {}
    if (!res?.ok || !data.url) {
      setBusy(null)
      setError(data.error ?? 'Abonnemangshanteringen kan inte öppnas just nu. Försök igen om en stund.')
      return
    }
    window.location.href = data.url
  }

  const sub = billing?.subscription
  const stripePlan = sub?.stripePlanId ? PLANS[sub.stripePlanId as PlanId] : null
  const hasSubscription = Boolean(stripePlan && sub?.status && !['canceled', 'incomplete_expired'].includes(sub.status))
  const activePlan = PLANS[(sub?.activePlanId ?? 'free') as PlanId] ?? PLANS.free
  const isPremium = stripePlan?.id === 'pro_max'
  const otherPlan = isPremium ? PLANS.pro : PLANS.pro_max
  // Under introduktionsrabatten visas inga planbyten. Servern avgör det mot Stripe (planChangeLocked) och spärrar
  // även i /api/billing/portal; detta är bara visningen.
  const introLocked = Boolean(sub?.planChangeLocked)
  const introLockNote = !introLocked ? ''
    : sub!.introEndsAt
      ? `Planbyte är inte möjligt medan introduktionsrabatten gäller (till ${date(sub!.introEndsAt)}). Därefter kan du byta plan som vanligt.`
      : 'Planbyte är inte möjligt medan introduktionsrabatten gäller. Därefter kan du byta plan som vanligt.'
  const resumeNote = 'Vill du återuppta ett uppsagt abonnemang under rabattperioden behöver du kontakta supporten på nils@zoltra.se.'

  const badge = !sub?.status ? null
    : sub.paymentFailed || sub.status === 'past_due' || sub.status === 'unpaid'
      ? { text: 'Betalningen misslyckades', cls: 'bg-red-50 text-red-700 border-red-200' }
      : sub.cancelAtPeriodEnd
        ? { text: `Uppsagt – tillgängligt till ${date(sub.cancelAt ?? sub.currentPeriodEnd)}`, cls: 'bg-amber-50 text-amber-800 border-amber-200' }
        : sub.status === 'active' || sub.status === 'trialing'
          ? { text: 'Aktivt', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
          : { text: 'Väntar på betalning', cls: 'bg-slate-50 text-slate-700 border-slate-200' }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          <a href="/" className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors">
            <span aria-hidden="true">←</span> Gå tillbaka till startsidan
          </a>
          <span className="font-bold text-slate-900 tracking-tight">Zoltra Leads</span>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Ditt abonnemang</h1>
          <p className="text-sm text-slate-500 mt-1">Se din plan och kvot, byt plan eller hantera betalningen.</p>
        </div>

        {notice && <p role="status" className="text-sm text-slate-700 bg-white border border-slate-200 rounded-xl px-4 py-3">{notice}</p>}
        {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3">{error}</p>}

        {billing === null ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 animate-pulse h-48" aria-label="Laddar" />
        ) : loggedIn === false ? (
          <section className="bg-white border border-slate-200 rounded-2xl p-6">
            <p className="text-sm text-slate-700">Logga in för att se ditt abonnemang.</p>
            <a href="/" className="inline-block mt-4 px-5 py-2.5 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 transition-colors">Till inloggningen</a>
          </section>
        ) : (
          <section className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="p-6 grid gap-6 sm:grid-cols-[1fr_auto] sm:items-start">
              {/* Vänster: plan och kvot */}
              <div className="space-y-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Nuvarande plan</p>
                  <div className="flex flex-wrap items-center gap-2 mt-1">
                    <h2 className="text-xl font-bold text-slate-900">{hasSubscription ? stripePlan!.name : activePlan.name}</h2>
                    {hasSubscription && badge && <span className={`text-xs font-medium border rounded-full px-2.5 py-0.5 ${badge.cls}`}>{badge.text}</span>}
                  </div>
                  {hasSubscription ? (
                    <>
                      <p className="text-sm text-slate-600 mt-1">
                        {formatSek(stripePlan!.price)} kr/mån exkl. moms
                        {!sub!.cancelAtPeriodEnd && sub!.currentPeriodEnd ? ` · förnyas ${date(sub!.currentPeriodEnd)}` : ''}
                      </p>
                      {sub!.introEndsAt && (
                        <p className="text-sm text-accent-700 mt-1">
                          Introduktionspris {formatSek(introPrice(stripePlan!.price))} kr/mån exkl. moms till {date(sub!.introEndsAt)}. Därefter ordinarie pris, {formatSek(stripePlan!.price)} kr/mån exkl. moms, automatiskt.
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-slate-600 mt-1">Free – {PLANS.free.limits.credits} engångskrediter och {PLANS.free.limits.leadSearches} leadsökningar.</p>
                  )}
                  {hasSubscription && activePlan.id !== stripePlan!.id && (
                    <p className="text-xs text-amber-700 mt-2">Kvoten för {stripePlan!.name} gäller när betalningen är bekräftad. Just nu gäller {activePlan.name}.</p>
                  )}
                </div>
                {quota && (
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">Kvar den här perioden</p>
                    <div className="max-w-xs"><HeaderQuota quota={quota} stacked /></div>
                  </div>
                )}
              </div>

              {/* Höger: åtgärder – en primär blå knapp och en sekundär */}
              <div className="flex flex-col gap-2 sm:min-w-[15rem]">
                {hasSubscription && sub!.cancelAtPeriodEnd && introLocked ? (
                  <p className="text-xs text-slate-500">
                    {introLockNote} {resumeNote}
                  </p>
                ) : hasSubscription && sub!.cancelAtPeriodEnd ? (
                  <>
                    {/* Uppsagt: att återuppta samma plan är det mest relevanta (ett planbyte tar också bort uppsägningen) */}
                    <button
                      type="button" onClick={() => open('manage')} disabled={busy !== null}
                      className="w-full px-5 py-2.5 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-60 transition-colors"
                    >
                      {busy === 'manage' ? 'Öppnar…' : 'Återuppta abonnemang'}
                    </button>
                    <p className="text-xs text-slate-500 text-center -mt-0.5">Fortsätt med {stripePlan!.name} efter {date(sub!.cancelAt ?? sub!.currentPeriodEnd)}</p>
                    <button
                      type="button" onClick={() => open('change')} disabled={busy !== null}
                      className="w-full px-5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 font-semibold text-sm hover:bg-slate-50 disabled:opacity-60 transition-colors"
                    >
                      {busy === 'change' ? 'Öppnar…' : `Byt till ${otherPlan.name}`}
                    </button>
                  </>
                ) : hasSubscription && introLocked ? (
                  <>
                    <p className="text-xs text-slate-500">{introLockNote}</p>
                    <button
                      type="button" onClick={() => open('manage')} disabled={busy !== null}
                      className="w-full px-5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 font-semibold text-sm hover:bg-slate-50 disabled:opacity-60 transition-colors"
                    >
                      {busy === 'manage' ? 'Öppnar…' : 'Ändra betalningsmetod'}
                    </button>
                  </>
                ) : hasSubscription ? (
                  <>
                    <button
                      type="button" onClick={() => open('change')} disabled={busy !== null}
                      className="w-full px-5 py-2.5 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-60 transition-colors"
                    >
                      {busy === 'change' ? 'Öppnar…' : isPremium ? 'Nedgradera abonnemang' : 'Uppgradera abonnemang'}
                    </button>
                    <p className="text-xs text-slate-500 text-center -mt-0.5">
                      Till {otherPlan.name}, {formatSek(otherPlan.price)} kr/mån · {otherPlan.limits.credits.toLocaleString('sv-SE')} krediter
                      {sub!.introEndsAt ? ` (introduktionspris ${formatSek(introPrice(otherPlan.price))} kr/mån exkl. moms till ${date(sub!.introEndsAt)})` : ''}
                    </p>
                    <button
                      type="button" onClick={() => open('manage')} disabled={busy !== null}
                      className="w-full px-5 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 font-semibold text-sm hover:bg-slate-50 disabled:opacity-60 transition-colors"
                    >
                      {busy === 'manage' ? 'Öppnar…' : 'Betalning och kvitton'}
                    </button>
                  </>
                ) : (
                  <a href="/#pris" className="w-full text-center px-5 py-2.5 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 transition-colors">Välj plan</a>
                )}
              </div>
            </div>

            {hasSubscription && (
              <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <p className="text-xs text-slate-500">
                  {isPremium
                    ? 'Byte till Pro börjar gälla vid nästa faktureringsperiod. Premiums förmåner gäller till periodens slut, och ingen mellanskillnad krediteras.'
                    : 'Byte till Premium gäller när den proportionerade mellanskillnaden för resten av perioden har betalats, vilket sker direkt. Redan använd kvot räknas av.'}
                  {' Planbyte är inte möjligt medan introduktionsrabatten gäller. När rabattperioden är slut kan du byta plan som vanligt.'}
                  {introLocked && ` ${resumeNote}`}
                </p>
                {sub!.cancelAtPeriodEnd ? (
                  <button type="button" onClick={() => open('manage')} disabled={busy !== null} className="text-sm font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap">
                    {introLocked ? 'Ändra betalningsmetod' : 'Betalning och kvitton'}
                  </button>
                ) : (
                  <button type="button" onClick={() => open('cancel')} disabled={busy !== null} className="text-sm font-medium text-slate-500 hover:text-red-700 whitespace-nowrap transition-colors">
                    {busy === 'cancel' ? 'Öppnar…' : 'Säg upp abonnemang'}
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        <p className="text-xs text-slate-500">
          Betalningar och ändringar hanteras säkert av Stripe. Läs mer i <a href="/abonnemangsvillkor" className="underline hover:text-slate-600">abonnemangsvillkoren</a>.
        </p>
      </main>
    </div>
  )
}
