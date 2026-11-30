'use client'
import { UserQuota, creditsLeft, leadSearchesLeft } from '@/lib/quota'
import { PLANS, CREDIT_COSTS } from '@/lib/plans'

interface QuotaBarProps {
  quota: UserQuota
}

function Bar({ used, limit, label, unit, warn }: { used: number; limit: number; label: string; unit: string; warn: boolean }) {
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 100
  const full = pct >= 100
  const barColor = full ? 'bg-red-500' : warn ? 'bg-amber-500' : 'bg-slate-900'
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-sm font-medium text-slate-800">{label}</span>
        <span className={`text-sm font-semibold tabular-nums ${full ? 'text-red-600' : warn ? 'text-amber-700' : 'text-slate-900'}`}>
          {full ? 'Slut' : `${(limit - used).toLocaleString('sv-SE')} kvar`}
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
        <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="text-xs text-slate-500 mt-1">{used.toLocaleString('sv-SE')} av {limit.toLocaleString('sv-SE')} {unit} använda</p>
    </div>
  )
}

export default function QuotaBar({ quota }: QuotaBarProps) {
  const plan = PLANS[quota.planId]
  const credits = creditsLeft(quota)
  const searches = leadSearchesLeft(quota)
  const creditsWarn = quota.creditsLimit > 0 && quota.creditsUsed / quota.creditsLimit >= 0.8
  const searchesWarn = quota.leadSearchesLimit > 0 && quota.leadSearchesUsed / quota.leadSearchesLimit >= 0.8
  const noCredits = credits < CREDIT_COSTS.emailGeneration
  const noSearches = searches === 0 || credits < CREDIT_COSTS.leadSearch

  const emptyMessage = plan.isOneTime
    ? quota.creditsLimit === 0
      ? 'Gratiskrediterna har redan använts för den här e-postadressen.'
      : 'Dina krediter är slut. Free-planens krediter är engångskrediter och fylls inte på.'
    : 'Dina krediter för den här perioden är slut. Nya krediter kommer när nästa betalda period börjar.'

  return (
    <div className={`rounded-2xl border p-5 shadow-card space-y-4 ${noCredits ? 'border-red-200 bg-red-50' : creditsWarn || searchesWarn ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-900 uppercase tracking-wider">
            Krediter
          </span>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
            {plan.name}, {plan.isOneTime ? 'engångskrediter' : 'förnyas varje betald period'}
          </span>
        </div>
        <a href="#pris" className="rounded-md text-xs font-semibold text-blue-700 hover:underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">Se planer</a>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
        <Bar used={quota.creditsUsed} limit={quota.creditsLimit} label="Krediter" unit="krediter" warn={creditsWarn} />
        <Bar used={quota.leadSearchesUsed} limit={quota.leadSearchesLimit} label="Leadsökningar" unit="sökningar" warn={searchesWarn} />
      </div>

      <p className="text-xs text-slate-500">
        En leadsökning kostar {CREDIT_COSTS.leadSearch} krediter. Tre mejlförslag kostar {CREDIT_COSTS.emailGeneration} kredit.
        Kopiering och redigering är gratis.
      </p>

      {noCredits ? (
        <p className="text-xs text-red-800 bg-white border border-red-200 rounded-lg px-3 py-2">{emptyMessage}</p>
      ) : noSearches ? (
        <p className="text-xs text-amber-900 bg-white border border-amber-200 rounded-lg px-3 py-2">
          {searches === 0
            ? 'Du har inga leadsökningar kvar. Du kan fortfarande skapa mejlförslag med dina krediter.'
            : `Du har för få krediter för en ny leadsökning (${CREDIT_COSTS.leadSearch} krediter). Du kan fortfarande skapa mejlförslag.`}
        </p>
      ) : creditsWarn ? (
        <p className="text-xs text-amber-900 bg-white border border-amber-200 rounded-lg px-3 py-2">Du har snart använt alla dina krediter.</p>
      ) : null}
    </div>
  )
}
