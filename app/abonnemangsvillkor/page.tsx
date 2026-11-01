import type { Metadata } from 'next'
import Link from 'next/link'
import LegalLayout, { Section } from '@/components/LegalLayout'
import { PLANS, CREDIT_COSTS } from '@/lib/plans'
import { priceExclVat, formatSek } from '@/lib/pricing'

export const metadata: Metadata = { title: 'Abonnemangsvillkor | Zoltra Leads' }

const { free, pro, pro_max: premium } = PLANS

export default function AbonnemangsvillkorPage() {
  return (
    <LegalLayout title="Abonnemangsvillkor">
      <Section title="Tillgänglighet">
        <p>
          Betalplanerna Pro och Premium går ännu inte att teckna. Villkoren beskriver vad som kommer att gälla när de öppnar.
          Free går att använda redan nu. Ingenting i villkoren begränsar dina rättigheter som konsument enligt tvingande lag.
        </p>
      </Section>

      <Section title="Planer och priser">
        <ul>
          <li><strong>{free.name}:</strong> 0 kr. {free.limits.credits} krediter en gång och högst {free.limits.leadSearches} leadsökningar.</li>
          <li>
            <strong>{pro.name}:</strong> {formatSek(pro.price)} kr/mån inklusive moms ({formatSek(priceExclVat(pro.price))} kr exklusive moms).
            {' '}{pro.limits.credits.toLocaleString('sv-SE')} krediter och högst {pro.limits.leadSearches} leadsökningar per period.
          </li>
          <li>
            <strong>{premium.name}:</strong> {formatSek(premium.price)} kr/mån inklusive moms ({formatSek(priceExclVat(premium.price))} kr exklusive moms).
            {' '}{premium.limits.credits.toLocaleString('sv-SE')} krediter och högst {premium.limits.leadSearches} leadsökningar per period.
          </li>
        </ul>
        <p>Varje abonnemang gäller en användare. Läs mer om personlig licens i <Link href="/villkor">användarvillkoren</Link>.</p>
      </Section>

      <Section title="Krediter">
        <ul>
          <li>En leadsökning kostar {CREDIT_COSTS.leadSearch} krediter. Tre mejlförslag kostar {CREDIT_COSTS.emailGeneration} kredit, även när du ber om nya förslag.</li>
          <li>Att kopiera, redigera och spara är gratis.</li>
          <li>Om en sökning eller ett mejlförslag misslyckas på grund av ett tekniskt fel får du tillbaka krediterna.</li>
          <li>Krediterna i en betalplan gäller under den betalda perioden. Krediter som inte används förs inte över till nästa period.</li>
          <li>Free-krediterna ges en gång och fylls inte på.</li>
        </ul>
      </Section>

      <Section title="Period, förnyelse och uppsägning">
        <p>
          En betalplan gäller en månad i taget och förnyas automatiskt tills den sägs upp. Uppsägningen gäller från slutet av
          den period du har betalat för, och du behåller tillgången till dess.
        </p>
      </Section>

      <Section title="Ångerrätt för konsumenter">
        <p>
          Som konsument har du 14 dagars ångerrätt från den dag avtalet ingås, enligt lagen om distansavtal och avtal utanför
          affärslokaler. Om du uttryckligen begär att tjänsten ska börja tillhandahållas under ångerfristen och sedan ångrar
          dig, kan du behöva betala för den del av tjänsten som redan har tillhandahållits.
        </p>
        <p>Företag som tecknar en betalplan i sin näringsverksamhet har ingen ångerrätt.</p>
      </Section>

      <Section title="Fel i tjänsten">
        <p>
          Om tjänsten inte fungerar som utlovat har du som konsument rätt till de påföljder som följer av lag, till exempel
          att felet avhjälps eller att priset sätts ned. Kontakta oss på kontakt@zoltra.se.
        </p>
      </Section>

      <Section title="Prisändringar">
        <p>
          Vi meddelar prisändringar i god tid innan de börjar gälla. Du kan säga upp abonnemanget innan ändringen träder i
          kraft.
        </p>
      </Section>
    </LegalLayout>
  )
}
