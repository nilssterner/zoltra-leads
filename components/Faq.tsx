import { PLANS, CREDIT_COSTS } from '@/lib/plans'
import { priceExclVat, formatSek } from '@/lib/pricing'

// Vanliga frågor. Endast svar som stämmer med hur tjänsten fungerar i dag.
// Siffrorna hämtas från konfigurationen så att de alltid stämmer med prisplanerna.

const sv = (n: number) => n.toLocaleString('sv-SE')
const { free, pro, pro_max: premium } = PLANS

const QUESTIONS = [
  {
    q: 'Vad kostar Zoltra?',
    a: `Free är gratis och ger ${free.limits.credits} krediter en gång. Pro kostar ${sv(pro.price)} kr/mån och Premium ${sv(premium.price)} kr/mån inklusive moms, det vill säga ${formatSek(priceExclVat(pro.price))} kr respektive ${formatSek(priceExclVat(premium.price))} kr exklusive moms. Betalplanerna är personliga månadsabonnemang för företag som förnyas varje månad tills du säger upp dem.`,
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

export default function Faq() {
  return (
    <section id="faq" className="py-16 sm:py-20 bg-white border-b border-slate-100 scroll-mt-16">
      <div className="max-w-3xl mx-auto px-4 sm:px-6">
        <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 mb-8 text-center">Vanliga frågor</h2>
        <div className="divide-y divide-slate-200 border-y border-slate-200">
          {QUESTIONS.map(({ q, a }) => (
            <details key={q} className="group py-4">
              <summary className="cursor-pointer list-none flex items-center justify-between gap-4 font-semibold text-slate-900 text-sm sm:text-base rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                {q}
                <span aria-hidden="true" className="text-slate-400 group-open:rotate-45 transition-transform">+</span>
              </summary>
              <p className="mt-3 text-sm text-slate-600 leading-relaxed">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
