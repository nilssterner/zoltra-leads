'use client'

import { useCallback, useEffect, useState } from 'react'

interface Review {
  id: string; type: string; user_id: string | null; stripe_event_id: string; stripe_subscription_id: string | null
  created_at: string; decision: string | null; stripe_verified_at: string | null; failed_notifications: string[]
  admin_sent_at: string | null; customer_sent_at: string | null; escalation_sent_at: string | null
}

const ACTIONS: { action: string; label: string; show: (r: Review) => boolean; confirm: string }[] = [
  { action: 'approve', label: 'Godkänn', show: r => !r.decision, confirm: 'Godkänn köpet? Betalplanen aktiveras för den betalda perioden.' },
  { action: 'reject', label: 'Avvisa', show: r => !r.decision, confirm: 'Avvisa köpet? Förmånerna förblir spärrade. Återbetala och säg upp manuellt i Stripe.' },
  { action: 'verify_stripe', label: 'Verifiera i Stripe', show: r => r.decision === 'rejected' && !r.stripe_verified_at, confirm: 'Kontrollera i Stripe att abonnemanget är uppsagt och allt återbetalt?' },
  { action: 'retry_notify', label: 'Skicka mejl igen', show: r => r.failed_notifications.length > 0, confirm: 'Försöka skicka de misslyckade mejlen igen?' },
]

const date = (s: string | null) => s ? new Date(s).toLocaleString('sv-SE') : '–'
const status = (r: Review) => !r.decision ? 'Olöst' : r.decision === 'approved' ? 'Godkänt' : r.stripe_verified_at ? 'Avvisat, verifierat' : 'Avvisat – återbetala och säg upp i Stripe'

export default function ReviewAdmin() {
  const [reviews, setReviews] = useState<Review[] | null>(null)
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/billing-reviews', { cache: 'no-store' })
    if (!res.ok) { setMessage('Ärendena kunde inte hämtas.'); return }
    setReviews((await res.json() as { reviews: Review[] }).reviews)
  }, [])
  useEffect(() => { void load() }, [load])

  async function act(review: Review, action: string, confirmText: string) {
    if (!password) { setMessage('Ange ditt lösenord först.'); return }
    if (!window.confirm(`Ärende ${review.id}: ${confirmText}`)) return
    setBusy(true)
    const res = await fetch('/api/admin/billing-reviews', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, reviewId: review.id, password }),
    })
    const body = await res.json().catch(() => ({})) as { error?: string; auditId?: string }
    setMessage(res.ok ? `Klart (audit ${body.auditId}).` : body.error ?? 'Åtgärden misslyckades.')
    setBusy(false)
    await load()
  }

  return (
    <main className="max-w-5xl mx-auto px-4 py-8 space-y-4">
      <h1 className="text-2xl font-bold text-slate-900">Granskning av köp</h1>
      <p className="text-sm text-slate-600">Ingen automatisk återbetalning eller uppsägning. Avvisade köp återbetalas och sägs upp manuellt i Stripe och verifieras här innan de avslutas.</p>
      <label className="block text-sm text-slate-700">
        Ditt lösenord (krävs för varje åtgärd)
        <input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)}
          className="mt-1 block w-full max-w-xs rounded-lg border border-slate-300 px-3 py-2" />
      </label>
      {message && <p role="status" className="text-sm text-slate-800">{message}</p>}
      {!reviews ? <p className="text-sm text-slate-500">Hämtar…</p> : reviews.length === 0 ? <p className="text-sm text-slate-500">Inga ärenden.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-slate-500">
              <th className="py-2 pr-3">Ärende</th><th className="pr-3">Typ</th><th className="pr-3">Skapat</th><th className="pr-3">Status</th><th className="pr-3">Mejl</th><th>Åtgärd</th>
            </tr></thead>
            <tbody>
              {reviews.map(r => (
                <tr key={r.id} className="border-t border-slate-200 align-top">
                  <td className="py-2 pr-3">{r.id}<div className="text-xs text-slate-500">{r.stripe_subscription_id ?? 'utan abonnemang'}</div></td>
                  <td className="pr-3">{r.type}</td>
                  <td className="pr-3">{date(r.created_at)}</td>
                  <td className="pr-3">{status(r)}</td>
                  <td className="pr-3">
                    {r.failed_notifications.length > 0
                      ? <span className="text-red-600">Misslyckades: {r.failed_notifications.join(', ')}</span>
                      : <span className="text-slate-500">admin {r.admin_sent_at ? '✓' : '–'} · kund {r.customer_sent_at ? '✓' : '–'}</span>}
                  </td>
                  <td className="space-x-2 whitespace-nowrap">
                    {ACTIONS.filter(a => a.show(r)).map(a => (
                      <button key={a.action} disabled={busy} onClick={() => act(r, a.action, a.confirm)}
                        className="rounded-lg border border-slate-300 px-2 py-1 hover:bg-slate-50 disabled:opacity-50">{a.label}</button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  )
}
