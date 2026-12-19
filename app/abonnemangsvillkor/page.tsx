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
      {/* JURIST: markerade formuleringar (kommentarer JURIST nedan) ska granskas före lansering, se docs/juridisk-granskning.md */}
      <Section title="Avtalspart">
        <p>
          Betalplanerna tillhandahålls av Zoltra Handelsbolag, organisationsnummer 969804-6092, momsregistreringsnummer
          SE969804609201, Siguldagatan, 521 40 Falköping, Sverige. E-post: nils@zoltra.se.
        </p>
      </Section>

      <Section title="Vem kan teckna en betalplan">
        <p>
          Betalplanerna Pro och Premium säljs endast till svenska företag, till exempel aktiebolag, handelsbolag och enskilda
          firmor, som köper i sin verksamhet. När du tecknar en betalplan bekräftar du att du köper för ett svenskt företag
          och anger företagets namn och svenska faktureringsadress i betalningsformuläret. Zoltra Leads säljs inte till
          privatpersoner eller utländska företag. Hur vi hanterar köp som behöver kontrolleras framgår av avsnittet Kontroll av köp.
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
            abonnemangsstart: {pro.name} {formatSek(introPrice(pro.price))} kr/mån exklusive moms ({formatSek(priceInclVat(introPrice(pro.price)))} kr
            inklusive 25 % moms) och {premium.name} {formatSek(introPrice(premium.price))} kr/mån exklusive moms
            ({formatSek(priceInclVat(introPrice(premium.price)))} kr inklusive 25 % moms).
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
          <li>Under rabattperioden kan du inte byta mellan {pro.name} och {premium.name}. Efter rabattperioden kan du byta plan som vanligt.</li>
          <li>Vill du återuppta ett uppsagt abonnemang under rabattperioden kontaktar du oss på nils@zoltra.se.</li>
          <li>Rabattperioden förlängs inte och börjar inte om vid uppsägning, återaktivering eller nytt abonnemang.</li>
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
          <li>Abonnemanget börjar gälla när betalningen är bekräftad. Planen och periodens krediter blir tillgängliga då, både vid start och vid varje förnyelse, om inte köpet behöver kontrolleras (se Kontroll av köp).</li>
          <li>Om en betalning inte går igenom gäller Free tills betalningen är genomförd.</li>
        </ul>
      </Section>

      <Section title="Kontroll av köp">
        <ul>
          <li>
            Vi kontrollerar ett köp manuellt om faktureringslandet saknas eller inte är Sverige. Under kontrollen är betalplanen
            tillfälligt inte aktiv och Free gäller. Du ser status under Konto och får ett mejl om att köpet kontrolleras.
          </li>
          <li>
            Har samma konto fått två abonnemang behåller det första abonnemanget sina förmåner medan det andra kontrolleras.
          </li>
          <li>
            Kan en betalning inte kopplas till ett konto kan inget konto spärras eller meddelas automatiskt. Ärendet hanteras
            manuellt.
          </li>
          <li>Vårt mål är att lämna besked inom två arbetsdagar. Det är inte en garanterad tidsfrist.</li>
          <li>Godkänns köpet blir betalplanen och periodens krediter tillgängliga direkt för den period du redan har betalat.</li>
          <li>
            Avvisas köpet aktiveras inte betalplanen. Vi säger upp abonnemanget och återbetalar manuellt det belopp du har betalat
            för det, inklusive moms, via vår betalleverantör Stripe.
            {/* JURIST: tidpunkt för återbetalningen anges inte; bedöm om en tidsangivelse eller ränta krävs. */}
          </li>
        </ul>
      </Section>

      <Section title="Återbetalning och betalningstvist">
        <ul>
          <li>
            Om en betalning för ditt aktuella abonnemang återbetalas helt, eller bestrids hos kortutgivaren (betalningstvist),
            pausas betalplanen och Free gäller medan vi kontrollerar ärendet. En delvis återbetalning pausar inte betalplanen.
          </li>
          <li>
            Gäller återbetalningen eller betalningstvisten ett tidigare abonnemang, eller kan den inte kopplas till ett
            abonnemang, registreras den för manuell kontroll utan att en annan aktiv betalplan pausas automatiskt.
          </li>
          <li>
            Avgörs en betalningstvist till vår fördel kan betalplanen återaktiveras efter kontroll. Har betalningen återbetalats
            helt eller gått tillbaka till dig genom betalningstvisten återaktiveras den inte, och abonnemanget kan sägas upp av oss.
            {/* JURIST: rätt att säga upp avtalet vid återbetalning eller betalningstvist, och om avgifter får tas ut (ingen avgift anges). */}
          </li>
          <li>Återbetalningar görs manuellt. Inga automatiska återbetalningar eller uppsägningar görs vid kontrollen.</li>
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
          {/* JURIST: bedöm formuleringen för enskilda firmor och befintliga konsumentkunder, och kryssrutan i köprutan om att
              abonnemanget börjar gälla direkt (den är en bekräftelse av starttidpunkten, inte ett avstående från ångerrätt). */}
        </p>
      </Section>

      <Section title="Fel i tjänsten">
        <p>
          Om tjänsten inte fungerar som utlovat, kontakta oss på nils@zoltra.se. Ansvarsbegränsningar finns i{' '}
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
