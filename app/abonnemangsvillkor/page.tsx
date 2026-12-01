import type { Metadata } from 'next'
import Link from 'next/link'
import LegalLayout, { Section } from '@/components/LegalLayout'
import { PLANS, CREDIT_COSTS } from '@/lib/plans'
import { priceInclVat, formatSek, introPrice, INTRO_OFFER, INTRO_OFFER_LAST_DAY } from '@/lib/pricing'

export const metadata: Metadata = { title: 'Abonnemangsvillkor | Zoltra Leads' }

const { free, pro, pro_max: premium } = PLANS

export default function AbonnemangsvillkorPage() {
  return (
    <LegalLayout title="Abonnemangsvillkor">
      <Section title="Vem kan teckna en betalplan">
        <p>
          Betalplanerna Pro och Premium säljs endast till svenska företag, till exempel aktiebolag, handelsbolag och enskilda
          firmor, som köper i sin verksamhet. När du tecknar en betalplan bekräftar du att du köper för ett svenskt företag
          och anger företagets namn och svenska faktureringsadress i betalningsformuläret. Zoltra Leads säljs inte till
          privatpersoner eller utländska företag. Ett köp som inte uppfyller detta kan sägas upp av oss och återbetalas.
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
            <strong>{pro.name}:</strong> {formatSek(pro.price)} kr/mån exklusive moms ({formatSek(priceInclVat(pro.price))} kr inklusive 25 % moms).
            {' '}{pro.limits.credits.toLocaleString('sv-SE')} krediter och högst {pro.limits.leadSearches} leadsökningar per period.
          </li>
          <li>
            <strong>{premium.name}:</strong> {formatSek(premium.price)} kr/mån exklusive moms ({formatSek(priceInclVat(premium.price))} kr inklusive 25 % moms).
            {' '}{premium.limits.credits.toLocaleString('sv-SE')} krediter och högst {premium.limits.leadSearches} leadsökningar per period.
          </li>
        </ul>
        <p>Varje abonnemang gäller en användare. Läs mer om personlig licens i <Link href="/villkor">användarvillkoren</Link>.</p>
      </Section>

      <Section title="Introduktionserbjudande">
        <p>När Zoltra erbjuder ett introduktionspris visas det på prissidan, före betalningen och i Stripes betalningsformulär. Då gäller följande:</p>
        <ul>
          <li>
            Erbjudandet ger {INTRO_OFFER.percentOff} % rabatt på ordinarie pris under de {INTRO_OFFER.months} första kalendermånaderna från
            abonnemangsstart: {pro.name} {formatSek(introPrice(pro.price))} kr/mån och {premium.name} {formatSek(introPrice(premium.price))} kr/mån.
            Därefter gäller ordinarie pris automatiskt.
          </li>
          <li>
            Erbjudandet gäller abonnemang som tecknas senast den {INTRO_OFFER_LAST_DAY} (svensk tid), det vill säga där betalningen
            i Stripes betalningsformulär är genomförd före den 1 mars 2027 kl. 00.00. Under den sista halvtimmen före gränsen kan en ny
            betalning bara startas till ordinarie pris. Abonnemang som tecknas från och med den 1 mars 2027 kostar ordinarie pris.
            Kunder som redan har fått introduktionspriset behåller det under sina {INTRO_OFFER.months} månader.
          </li>
          <li>Erbjudandet gäller endast nya betalande kunder och en gång per kund. Det gäller inte om du tidigare har haft en betald plan eller om erbjudandet redan har använts för samma e-postadress, även med ett konto som har raderats.</li>
          <li>Krediter och sökgränser är desamma som till ordinarie pris.</li>
          <li>Byter du från {pro.name} till {premium.name} under rabattperioden gäller rabatten för den nya planen under den tid som återstår. Rabattperioden förlängs inte och börjar inte om vid planbyte, uppsägning, återaktivering eller nytt abonnemang.</li>
          <li>Erbjudandet kan inte kombineras med andra rabatter.</li>
        </ul>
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
