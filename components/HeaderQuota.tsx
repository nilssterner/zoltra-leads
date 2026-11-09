import { UserQuota, creditsLeft, leadSearchesLeft } from '@/lib/quota'

// Kompakt kvotvisning i headern: återstående / totalt. Stapeln är full när hela kvoten återstår.

function MiniBar({ label, left, limit }: { label: string; left: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, (left / limit) * 100) : 0
  const color = left === 0 ? 'bg-red-500' : pct <= 20 ? 'bg-amber-500' : 'bg-slate-900'
  return (
    <div className="min-w-[7.5rem]" title={`${label}: ${left.toLocaleString('sv-SE')} kvar av ${limit.toLocaleString('sv-SE')}`}>
      <div className="flex items-center justify-between gap-2 text-[11px] leading-none mb-1">
        <span className="text-slate-500">{label}</span>
        <span className="font-semibold text-slate-700 tabular-nums">{left.toLocaleString('sv-SE')} / {limit.toLocaleString('sv-SE')}</span>
      </div>
      <div
        className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden"
        role="progressbar"
        aria-label={`${label} kvar`}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={left}
      >
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export default function HeaderQuota({ quota, stacked = false }: { quota: UserQuota; stacked?: boolean }) {
  return (
    <div className={stacked ? 'space-y-3' : 'flex items-center gap-4'}>
      <MiniBar label="Krediter" left={creditsLeft(quota)} limit={quota.creditsLimit} />
      <MiniBar label="Leadsökningar" left={leadSearchesLeft(quota)} limit={quota.leadSearchesLimit} />
    </div>
  )
}
