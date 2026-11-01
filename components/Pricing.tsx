import { PLANS } from '@/lib/plans'
import { priceExclVat, formatSek } from '@/lib/pricing'

function CheckIcon() {
  return (
    <svg className="w-4 h-4 text-slate-400 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
    </svg>
  )
}

// Start visas inte längre; pro_max visas som Premium
const PLAN_ORDER = ['free', 'pro', 'pro_max'] as const

interface PricingProps {
  /** Köpbara planer enligt servern (Stripe konfigurerat). Saknas: inget går att köpa. */
  available?: { pro: boolean; pro_max: boolean }
  onChoose?: (planId: 'pro' | 'pro_max') => void
}

export default function Pricing({ available, onChoose }: PricingProps = {}) {
  const anyAvailable = Boolean(available?.pro || available?.pro_max)
  return (
    <section id="pris" className="py-16 sm:py-20 bg-white border-b border-slate-100">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="text-center mb-12">
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-3">Välj din plan</h2>
          <p className="text-slate-600 text-sm sm:text-base">
            Alla planer använder samma krediter. Free kan användas direkt.{anyAvailable ? ' Betalplanerna är personliga månadsabonnemang.' : ' Betalplanerna går inte att köpa ännu.'}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {PLAN_ORDER.map(planId => {
            const plan = PLANS[planId]
            const isHighlighted = plan.badge != null

            return (
              <div
                key={plan.id}
                className={`relative rounded-2xl border flex flex-col overflow-hidden ${
                  isHighlighted ? 'border-slate-900' : 'border-slate-200'
                }`}
              >

                {/* Header */}
                <div className={`px-5 pt-5 pb-4 ${isHighlighted ? 'bg-slate-900' : 'bg-slate-50'}`}>
                  <p className={`text-xs font-semibold uppercase tracking-wider mb-1 ${isHighlighted ? 'text-slate-300' : 'text-slate-400'}`}>
                    {plan.name}
                  </p>
                  {plan.price === 0 ? (
                    <div className="flex items-baseline gap-1">
                      <span className={`text-3xl font-bold ${isHighlighted ? 'text-white' : 'text-slate-900'}`}>0 kr</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-baseline gap-1">
                        <span className={`text-3xl font-bold ${isHighlighted ? 'text-white' : 'text-slate-900'}`}>
                          {formatSek(plan.price)} kr
                        </span>
                        <span className={`text-sm ${isHighlighted ? 'text-slate-300' : 'text-slate-500'}`}>/mån inkl. moms</span>
                      </div>
                      <p className={`text-sm mt-0.5 ${isHighlighted ? 'text-slate-300' : 'text-slate-500'}`}>
                        {formatSek(priceExclVat(plan.price))} kr/mån exkl. moms · förnyas varje månad
                      </p>
                    </>
                  )}
                  <p className={`text-xs mt-1 ${isHighlighted ? 'text-slate-300' : 'text-slate-400'}`}>
                    {plan.isOneTime ? 'Engångskrediter som inte fylls på' : 'Nya krediter varje betald period'}
                  </p>
                </div>

                {/* Krediter och sökgräns */}
                <div className="px-5 py-3 border-b border-slate-100 bg-white">
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>Krediter</span>
                    <span className="font-semibold text-slate-900">{plan.limits.credits.toLocaleString('sv-SE')}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-600 mt-1">
                    <span>Max leadsökningar</span>
                    <span className="font-semibold text-slate-900">{plan.limits.leadSearches.toLocaleString('sv-SE')}</span>
                  </div>
                </div>

                {/* Features */}
                <div className="px-5 py-4 flex-1 bg-white">
                  <ul className="space-y-2">
                    {plan.features.map((f, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <CheckIcon />
                        <span className="text-xs text-slate-700">{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* CTA */}
                <div className="px-5 pb-5 bg-white">
                  {plan.price === 0 ? (
                    <a
                      href="#app"
                      className="block w-full text-center py-2.5 rounded-xl border border-slate-200 text-slate-700 font-semibold text-sm hover:bg-slate-50 transition-colors"
                    >
                      Kom igång gratis
                    </a>
                  ) : (planId === 'pro' || planId === 'pro_max') && available?.[planId] && onChoose ? (
                    <button
                      type="button"
                      onClick={() => onChoose(planId)}
                      className="block w-full text-center py-2.5 rounded-xl bg-slate-900 text-white font-semibold text-sm hover:bg-slate-800 transition-colors"
                    >
                      Välj {plan.name}
                    </button>
                  ) : (
                    <p className="w-full py-2.5 rounded-xl border border-dashed border-slate-300 text-center text-sm text-slate-600">
                      Går inte att teckna ännu
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        <p className="text-center text-xs text-slate-400 mt-6">
          Priserna är inklusive 25 % moms. Priset exklusive moms visas under. Läs mer i <a href="/abonnemangsvillkor" className="underline hover:text-slate-700">abonnemangsvillkoren</a>.
        </p>
      </div>
    </section>
  )
}
