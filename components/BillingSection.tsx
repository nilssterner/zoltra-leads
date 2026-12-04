'use client'
import { useEffect, useState } from 'react'
import { PLANS, PlanId } from '@/lib/plans'
import { BillingStatus, fetchBillingStatus } from '@/lib/billing/types'
import { formatSek, introPrice } from '@/lib/pricing'

// Abonnemangsstatus i kontorutan. Allt hämtas från servern (verifierad databasstatus).

const STATUS_TEXT: Record<string, string> = {
  active: 'Aktivt',
  trialing: 'Aktivt',
  past_due: 'Betalningen misslyckades – uppdatera betalningsuppgifterna',
  unpaid: 'Obetalt – planen är pausad',
  incomplete: 'Väntar på betalning',
  incomplete_expired: 'Betalningen slutfördes inte',
  canceled: 'Uppsagt',
  paused: 'Pausat',
}

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('sv-SE') : '')

export default function BillingSection() {
  const [billing, setBilling] = useState<BillingStatus | null>(null)

  // Hämta missade Stripe-händelser först (idempotent), så att t.ex. en återaktivering syns direkt
  useEffect(() => {
    fetch('/api/billing/sync', { method: 'POST' }).catch(() => null).then(fetchBillingStatus).then(setBilling)
  }, [])

  const sub = billing?.subscription
  if (!sub) return null
  const activeName = PLANS[sub.activePlanId as PlanId]?.name ?? 'Free'


  return (
    <div className="px-6 py-5 space-y-2 border-b border-slate-100">
      <h3 className="text-sm font-semibold text-slate-900">Abonnemang</h3>
      <p className="text-xs text-slate-600">Plan som gäller nu: <strong>{activeName}</strong></p>
      {sub.stripePlanId && PLANS[sub.stripePlanId as PlanId] && sub.status !== 'canceled' && (
        <p className="text-xs text-slate-600">
          {PLANS[sub.stripePlanId as PlanId].name}: {formatSek(PLANS[sub.stripePlanId as PlanId].price)} kr/mån exkl. moms{sub.cancelAtPeriodEnd ? '' : ', förnyas månadsvis'}
        </p>
      )}
      {sub.status && (
        <p className="text-xs text-slate-600">
          {PLANS[sub.stripePlanId as PlanId]?.name ?? ''}: {sub.cancelAtPeriodEnd && sub.status === 'active' ? 'Uppsagt' : STATUS_TEXT[sub.status] ?? sub.status}
          {sub.cancelAtPeriodEnd && (sub.cancelAt ?? sub.currentPeriodEnd) ? ` – tillgängligt till ${date(sub.cancelAt ?? sub.currentPeriodEnd)}` : ''}
          {!sub.cancelAtPeriodEnd && sub.status === 'active' && sub.currentPeriodEnd ? ` – förnyas ${date(sub.currentPeriodEnd)}` : ''}
        </p>
      )}
      {sub.introEndsAt && PLANS[sub.stripePlanId as PlanId] && sub.status !== 'canceled' && (
        <p className="text-xs text-slate-600">
          Introduktionspris {formatSek(introPrice(PLANS[sub.stripePlanId as PlanId].price))} kr/mån exkl. moms till {date(sub.introEndsAt)}, därefter ordinarie pris {formatSek(PLANS[sub.stripePlanId as PlanId].price)} kr/mån exkl. moms automatiskt.
        </p>
      )}
      {sub.paymentFailed && <p className="text-xs text-red-600">Den senaste betalningen misslyckades.</p>}
      {sub.review === 'pending' && (
        <p className="text-xs text-amber-700">Ditt köp granskas. Under granskningen gäller Free. Du får besked inom två arbetsdagar.</p>
      )}
      {sub.review === 'paused' && (
        <p className="text-xs text-amber-700">Betalplanen är pausad efter en återbetalning eller betalningstvist. Kontakta nils@zoltra.se.</p>
      )}
      {sub.review === 'rejected' && (
        <p className="text-xs text-red-600">Köpet kunde inte godkännas. Betalplanen aktiveras inte. Vi återbetalar och säger upp abonnemanget – kontakta nils@zoltra.se vid frågor.</p>
      )}
      {sub.canManage && (
        <a href="/abonnemang" className="block w-full text-center py-2.5 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50 transition-colors">
          Hantera abonnemang
        </a>
      )}
    </div>
  )
}
