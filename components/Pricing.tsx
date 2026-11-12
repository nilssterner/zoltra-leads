import { PLANS } from '@/lib/plans'
import { priceExclVat, formatSek, introPrice, INTRO_OFFER, INTRO_OFFER_LAST_DAY } from '@/lib/pricing'

function CheckIcon() {
  return (
    <svg aria-hidden="true" className="w-4 h-4 text-slate-900 flex-shrink-0 mt-px" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.25}>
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
  /** Introduktionserbjudandet är aktivt (servern har en kupong konfigurerad) */
  introOffer?: boolean
}

export default function Pricing({ available, onChoose, introOffer }: PricingProps = {}) {
  const anyAvailable = Boolean(available?.pro || available?.pro_max)
  return (
    <section id="pris" className="py-16 sm:py-24 bg-slate-50 border-b border-slate-200 scroll-mt-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="max-w-2xl mx-auto text-center mb-12">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent-700 mb-3">Priser</p>
          <h2 className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight mb-3">Välj din plan</h2>
          <p className="text-slate-600 text-base">
            Alla planer använder samma krediter. Free kan användas direkt.{anyAvailable ? ' Betalplanerna är personliga månadsabonnemang.' : ' Betalplanerna går inte att köpa ännu.'}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 items-stretch">
          {PLAN_ORDER.map(planId => {
            const plan = PLANS[planId]
            // Pro lyfts fram som rekommenderad plan
            const isHighlighted = plan.badge != null || planId === 'pro'
            const muted = isHighlighted ? 'text-slate-300' : 'text-slate-500'

            return (
              <div
                key={plan.id}
                className={`relative rounded-2xl border flex flex-col overflow-hidden bg-white ${
                  isHighlighted ? 'border-slate-900 shadow-elevated lg:-my-2' : 'border-slate-200 shadow-card'
                }`}
              >

                {/* Header */}
                <div className={`px-6 pt-6 pb-5 ${isHighlighted ? 'bg-slate-900' : 'bg-white border-b border-slate-100'}`}>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    {isHighlighted && (
                      <span className="order-2 rounded-full bg-accent-500 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        {plan.badge ?? 'Rekommenderad'}
                      </span>
                    )}
                    <p className={`order-1 text-sm font-semibold ${isHighlighted ? 'text-white' : 'text-slate-900'}`}>
                      {plan.name}
                    </p>
                  </div>
                  {plan.price === 0 ? (
                    <div className="flex items-baseline gap-1">
                      <span className={`text-4xl font-bold tracking-tight ${isHighlighted ? 'text-white' : 'text-slate-900'}`}>0 kr</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-baseline gap-x-1.5">
                        <span className={`text-4xl font-bold tracking-tight ${isHighlighted ? 'text-white' : 'text-slate-900'}`}>
                          {formatSek(plan.price)} kr
                        </span>
                        <span className={`text-sm ${muted}`}>/mån inkl. moms</span>
                      </div>
                      {/* Med introduktionspris visas bara priser inklusive moms (enligt den nuvarande, preliminära
                          prismodellen), så att exklusive-priset inte blandas ihop med introduktionspriset */}
                      {introOffer ? (
                        <>
                          <p className={`text-sm mt-1 ${muted}`}>Ordinarie månadspris · förnyas varje månad</p>
                          <div className={`mt-3 rounded-xl px-3 py-2.5 text-sm ${isHighlighted ? 'bg-white/10 text-white' : 'bg-accent-50 text-slate-900'}`}>
                            <p className={`text-xs font-semibold uppercase tracking-wider ${isHighlighted ? 'text-accent-200' : 'text-accent-700'}`}>Introduktionspris för nya kunder</p>
                            <p className="mt-1"><strong>{formatSek(introPrice(plan.price))} kr/mån inkl. moms</strong> de {INTRO_OFFER.months} första månaderna</p>
                            <p className={`mt-0.5 ${muted}`}>Därefter ordinarie pris, {formatSek(plan.price)} kr/mån inkl. moms, automatiskt</p>
                          </div>
                        </>
                      ) : (
                        <p className={`text-sm mt-1 ${muted}`}>
                          {formatSek(priceExclVat(plan.price))} kr/mån exkl. moms · förnyas varje månad
                        </p>
                      )}
                    </>
                  )}
                  <p className={`text-xs mt-2 ${muted}`}>
                    {plan.isOneTime ? 'Engångskrediter som inte fylls på' : 'Nya krediter varje betald period'}
                  </p>
                </div>

                {/* Krediter och sökgräns */}
                <dl className="mx-6 mt-5 grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2.5">
                    <dt className="text-xs text-slate-600">Krediter</dt>
                    <dd className="text-lg font-semibold text-slate-900 tabular-nums">{plan.limits.credits.toLocaleString('sv-SE')}</dd>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2.5">
                    <dt className="text-xs text-slate-600">Max leadsökningar</dt>
                    <dd className="text-lg font-semibold text-slate-900 tabular-nums">{plan.limits.leadSearches.toLocaleString('sv-SE')}</dd>
                  </div>
                </dl>

                {/* Features */}
                <div className="px-6 py-5 flex-1">
                  <ul className="space-y-2.5">
                    {plan.features.map((f, i) => (
                      <li key={i} className="flex items-start gap-2.5">
                        <CheckIcon />
                        <span className="text-sm text-slate-700">{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* CTA */}
                <div className="px-6 pb-6">
                  {plan.price === 0 ? (
                    <a
                      href="#app"
                      className="block w-full text-center py-3 rounded-xl border border-slate-300 bg-white text-slate-900 font-semibold text-sm hover:border-slate-400 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
                    >
                      Kom igång gratis
                    </a>
                  ) : (planId === 'pro' || planId === 'pro_max') && available?.[planId] && onChoose ? (
                    <button
                      type="button"
                      onClick={() => onChoose(planId)}
                      className={`block w-full text-center py-3 rounded-xl font-semibold text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 ${
                        isHighlighted ? 'bg-slate-900 text-white shadow-raised hover:bg-slate-800 active:bg-slate-950' : 'border border-slate-900 bg-white text-slate-900 hover:bg-slate-50'
                      }`}
                    >
                      Välj {plan.name}
                    </button>
                  ) : (
                    <p className="flex w-full items-center justify-center gap-2 py-3 rounded-xl bg-slate-100 text-center text-sm font-medium text-slate-600">
                      <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      Går inte att teckna ännu
                    </p>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        <p className="text-center text-xs text-slate-500 mt-8">
          {introOffer
            ? 'Alla priser, även introduktionspriset, är inklusive 25 % moms. Priset exklusive moms finns i abonnemangsvillkoren. '
            : 'Priserna är inklusive 25 % moms. Priset exklusive moms visas under. '}
          Läs mer i <a href="/abonnemangsvillkor" className="underline underline-offset-2 hover:text-slate-800">abonnemangsvillkoren</a>.
        </p>
        {introOffer && (
          <p className="text-center text-xs text-slate-500 mt-2">
            Introduktionspriset ({INTRO_OFFER.percentOff} % rabatt) gäller nya betalande kunder under de {INTRO_OFFER.months} första kalendermånaderna från abonnemangsstart.
            Därefter gäller ordinarie pris automatiskt. Erbjudandet gäller en gång per kund och för abonnemang som tecknas senast {INTRO_OFFER_LAST_DAY}.
          </p>
        )}
      </div>
    </section>
  )
}
