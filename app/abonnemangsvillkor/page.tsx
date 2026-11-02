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
      <Section title="Vem kan teckna en betalplan">
        <p>
          Betalplanerna Pro och Premium säljs endast till företag och andra som köper i sin näringsverksamhet. När du tecknar
          en betalplan bekräftar du att du köper för ett företag. Zoltra Leads säljs inte till privatpersoner.
        </p>
        <p>
          Har du tecknat ett abonnemang som privatperson innan de här villkoren började gälla påverkas det inte, och du har kvar
          de rättigheter du har som konsument enligt tvingande lag.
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

      <Section title="Betalning och förnyelse">
        <ul>
          <li>Betalningen hanteras av vår betalleverantör Stripe. Zoltra tar inte emot och lagrar inte dina kortuppgifter.</li>
          <li>En betalplan gäller en månad i taget och betalas i förskott. Den förnyas och debiteras automatiskt varje månad tills den sägs upp.</li>
          <li>Planen och periodens krediter blir tillgängliga när betalningen är bekräftad, både vid start och vid varje förnyelse.</li>
          <li>Om en betalning inte går igenom gäller Free tills betalningen är genomförd.</li>
        </ul>
      </Section>

      <Section title="Uppsägning och tillgång">
        <p>
          Du kan säga upp abonnemanget när som helst under Konto, Hantera abonnemang. Uppsägningen gäller från slutet av den
          period du har betalat för. Du behåller planen och periodens krediter till dess, och därefter gäller Free.
        </p>
        <p>
          Ett pågående abonnemang måste sägas upp innan du kan radera ditt konto.
        </p>
      </Section>

      <Section title="Ångerrätt">
        <p>
          Ångerrätten enligt lagen om distansavtal och avtal utanför affärslokaler gäller konsumenter. Eftersom betalplanerna
          endast säljs till företag finns ingen ångerrätt.
        </p>
      </Section>

      <Section title="Fel i tjänsten">
        <p>
          Om tjänsten inte fungerar som utlovat, kontakta oss på kontakt@zoltra.se. Ansvarsbegränsningar finns i{' '}
          <Link href="/villkor">användarvillkoren</Link>.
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
