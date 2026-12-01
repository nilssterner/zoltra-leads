import { PLANS, CREDIT_COSTS } from '@/lib/plans'
import { priceInclVat, formatSek, introPrice, INTRO_OFFER, INTRO_OFFER_LAST_DAY } from '@/lib/pricing'

// Vanliga frågor. Endast svar som stämmer med hur tjänsten fungerar i dag.
// Siffrorna hämtas från konfigurationen så att de alltid stämmer med prisplanerna.

const sv = (n: number) => n.toLocaleString('sv-SE')
const { free, pro, pro_max: premium } = PLANS

const QUESTIONS = [
  {
    q: 'Vad kostar Zoltra?',
    a: `Free är gratis och ger ${free.limits.credits} krediter en gång. Pro kostar ${sv(pro.price)} kr/mån och Premium ${sv(premium.price)} kr/mån exklusive moms, det vill säga ${formatSek(priceInclVat(pro.price))} kr respektive ${formatSek(priceInclVat(premium.price))} kr inklusive 25 % moms. Betalplanerna är personliga månadsabonnemang för svenska företag som förnyas varje månad tills du säger upp dem.`,
  },
  {
    q: 'Hur fungerar krediterna?',
    a: `En leadsökning kostar ${CREDIT_COSTS.leadSearch} krediter och tre mejlförslag kostar ${CREDIT_COSTS.emailGeneration} kredit, även när du ber om nya förslag. Att kopiera, redigera och spara är gratis. Blir det ett tekniskt fel får du tillbaka krediterna.`,
  },
  {
    q: 'Hur många sökningar kan jag göra?',
    a: `Free ger högst ${free.limits.leadSearches} leadsökningar. Pro ger ${sv(pro.limits.credits)} krediter och högst ${pro.limits.leadSearches} sökningar per månad, Premium ${sv(premium.limits.credits)} krediter och högst ${premium.limits.leadSearches} sökningar per månad. Krediter som inte används förs inte över till nästa period.`,
  },
  {
    q: 'Skickar Zoltra mejlen åt mig?',
    a: 'Nej. Du kopierar förslaget och skickar det själv från ditt eget mejlprogram. Utskick direkt från Zoltra finns inte i dag.',
  },
  {
    q: 'Var kommer uppgifterna om företagen ifrån?',
    a: 'Företagsuppgifterna kommer från SCB:s företagsregister. Saknas telefonnummer eller e-postadress kan de kompletteras från företagets egen webbplats. Uppgifter som är spärrade hos SCB visas inte. Uppgifterna kan vara inaktuella, så kontrollera dem innan du kontaktar företaget.',
  },
  {
    q: 'Vem kan se mina uppgifter?',
    a: 'Din företagsprofil, dina mejlförslag och dina sparade leads är kopplade till ditt konto och visas bara för dig. Kontot är en personlig licens och kan vara inloggat på högst två enheter samtidigt.',
  },
]

// Visas bara när introduktionserbjudandet är aktivt
const INTRO_QUESTION = {
  q: 'Finns det ett introduktionspris?',
  a: `Ja, för nya betalande kunder som tecknar ett abonnemang senast ${INTRO_OFFER_LAST_DAY}. De ${INTRO_OFFER.months} första kalendermånaderna från abonnemangsstart får du ${INTRO_OFFER.percentOff} % rabatt: Pro kostar då ${formatSek(introPrice(pro.price))} kr/mån och Premium ${formatSek(introPrice(premium.price))} kr/mån exklusive moms. Därefter gäller ordinarie pris, ${sv(pro.price)} respektive ${sv(premium.price)} kr/mån exklusive moms, automatiskt. Krediterna och sökgränserna är desamma som till ordinarie pris. Erbjudandet gäller en gång per kund och börjar inte om om du byter plan, säger upp eller tecknar ett nytt abonnemang.`,
}

export default function Faq({ introOffer }: { introOffer?: boolean } = {}) {
  const questions = introOffer ? [QUESTIONS[0], INTRO_QUESTION, ...QUESTIONS.slice(1)] : QUESTIONS
  return (
    <section id="faq" className="py-16 sm:py-24 bg-white border-b border-slate-200 scroll-mt-16">
      <div className="max-w-3xl mx-auto px-4 sm:px-6">
        <div className="text-center mb-10">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent-700 mb-3">Frågor och svar</p>
          <h2 className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight">Vanliga frågor</h2>
        </div>
        <div className="space-y-3">
          {questions.map(({ q, a }) => (
            <details key={q} className="group rounded-xl border border-slate-200 bg-white shadow-card transition-colors hover:border-slate-300 open:border-slate-300">
              <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden flex items-center justify-between gap-4 px-5 py-4 font-semibold text-slate-900 text-sm sm:text-base rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                {q}
                <span aria-hidden="true" className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full border border-slate-200 text-slate-600 transition group-open:rotate-180 group-open:border-slate-900 group-open:bg-slate-900 group-open:text-white">
                  <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                  </svg>
                </span>
              </summary>
              <p className="px-5 pb-5 -mt-1 text-sm text-slate-600 leading-relaxed">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
