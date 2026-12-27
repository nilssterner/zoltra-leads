import type { Metadata } from 'next'
import Link from 'next/link'
import LegalLayout, { Section } from '@/components/LegalLayout'

export const metadata: Metadata = { title: 'Användarvillkor | Zoltra Leads' }

export default function VillkorPage() {
  return (
    <LegalLayout title="Användarvillkor">
      <Section title="Om villkoren">
        <p>
          Villkoren gäller när du använder Zoltra, som tillhandahålls av Zoltra Handelsbolag, organisationsnummer 969804-6092, Siguldagatan, 521 40 Falköping.
          Zoltra Leads är avsett för företag och för dig som använder tjänsten i din näringsverksamhet. Betalplanerna säljs
          endast till företag. För betalplaner gäller dessutom <Link href="/abonnemangsvillkor">abonnemangsvillkoren</Link>.
        </p>
        <p>
          Har du tecknat ett abonnemang som privatperson innan betalplanerna begränsades till företag har du kvar de rättigheter
          du har som konsument enligt tvingande lag. Ingenting i villkoren begränsar dem.
        </p>
      </Section>

      <Section title="Tjänsten">
        <p>
          Zoltra hjälper dig att hitta potentiella kunder bland företag och skriva förslag på säljmejl. Zoltra skickar inga mejl åt dig. Du kopierar förslagen och skickar dem själv.
        </p>
        <p>Funktionerna kostar krediter enligt prisplanerna. Att kopiera, redigera och spara är gratis.</p>
        <p>
          För att skydda tjänsten finns också tekniska gränser för hur många förfrågningar som kan göras inom en viss tid,
          och en sökning eller ett mejlförslag åt gången per konto. Når du en sådan gräns dras inga krediter.
        </p>
      </Section>

      <Section title="Konto och personlig licens">
        <ul>
          <li>Ett konto är personligt och får bara användas av en person. Det gäller även konton som används i ett företag.</li>
          <li>Ett konto kan vara inloggat på högst två enheter samtidigt.</li>
          <li>Du ansvarar för att dina inloggningsuppgifter inte används av någon annan.</li>
          <li>Du får inte skapa flera konton för att få gratiskrediter mer än en gång.</li>
          <li>Du kan när som helst radera ditt konto under Konto i Zoltra.</li>
        </ul>
      </Section>

      <Section title="AI-genererat innehåll">
        <p>
          Mejlförslag tas fram med hjälp av AI. De kan vara ofullständiga eller felaktiga och är förslag,
          inte fakta. Läs alltid igenom och anpassa innehållet innan du använder det. Du ansvarar för det du skickar.
        </p>
      </Section>

      <Section title="Företagsuppgifter">
        <p>
          Företagsuppgifter i sökresultaten kommer från SCB:s företagsregister. Telefonnummer och e-postadress som saknas i
          registret kan kompletteras från företagets egen webbplats. Uppgifter som är spärrade hos SCB visas inte. Uppgifterna
          kan vara inaktuella eller felaktiga. Kontrollera dem innan du kontaktar företaget.
        </p>
        <p>
          Uppgifter från SCB:s företagsregister sparas i Zoltra i högst 28 dagar från att de först sparades. Därefter tas de
          bort ur sökhistoriken, dina sparade leads och mejlhistoriken; dina egna anteckningar, din status och din uppföljning
          finns kvar. Uppgifterna från registret ingår inte när du laddar ner en kopia av dina uppgifter.
          {/* JURIST: bedöm om villkoren behöver reglera kundens egen vidare användning av SCB-uppgifter utanför Zoltra (SCB:s villkor för vidareförmedling är inte skriftligt verifierade). */}
        </p>
        <p>
          Leads som sparades med en tidigare version av Zoltra kan innehålla uppgifter från Google Places. För dem gäller
          Googles <a href="https://maps.google.com/help/terms_maps/" target="_blank" rel="noreferrer">tilläggsvillkor för Google Maps</a> och
          {' '}<a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Googles integritetspolicy</a>.
        </p>
      </Section>

      <Section title="Ditt ansvar när du kontaktar andra">
        <p>
          När du använder uppgifter från Zoltra för att kontakta någon ansvarar du själv för att kontakten följer gällande lag,
          bland annat dataskyddsförordningen och marknadsföringslagen. Det innebär till exempel att du ska ha stöd i lag för
          att kontakta en person, att mottagaren ska kunna tacka nej till fler kontakter och att du inte skickar
          marknadsföring via e-post till privatpersoner utan deras samtycke.
        </p>
      </Section>

      <Section title="Förbjuden användning">
        <p>Du får inte använda Zoltra för att:</p>
        <ul>
          <li>skicka massutskick eller skräppost,</li>
          <li>kontakta privatpersoner i strid med dataskyddsförordningen eller marknadsföringslagen,</li>
          <li>vilseleda, trakassera eller bedra någon,</li>
          <li>samla in, kopiera eller sälja vidare företagsuppgifter i stor skala utanför Zoltra,</li>
          <li>kringgå krediter, sökgränser eller andra tekniska begränsningar,</li>
          <li>använda tjänsten automatiserat eller på ett sätt som belastar den onormalt,</li>
          <li>bryta mot lag eller mot villkoren för de källor som företagsuppgifterna kommer från.</li>
        </ul>
        <p>Vid allvarliga eller upprepade överträdelser kan vi stänga av kontot.</p>
      </Section>

      <Section title="Ansvar">
        <p>
          Vi strävar efter att tjänsten ska fungera, men kan inte garantera att den alltid är tillgänglig eller att
          företagsuppgifterna är korrekta. För dig som använder Zoltra i näringsverksamhet ansvarar vi inte för indirekta
          skador, till exempel utebliven affär. Den begränsningen gäller inte om vi har orsakat skadan med uppsåt eller genom
          grov vårdslöshet, och den gäller inte befintliga konsumentkunder.
        </p>
      </Section>

      <Section title="Ändringar">
        <p>
          Vi kan ändra villkoren. Väsentliga ändringar meddelar vi innan de börjar gälla. Vi sparar vilken version av
          villkoren du godkände när du skapade ditt konto.
        </p>
      </Section>

      <Section title="Tillämplig lag och tvister">
        <p>
          Svensk lag gäller. Tvister prövas av svensk allmän domstol. Om du är befintlig konsumentkund kan du också vända dig
          till Allmänna reklamationsnämnden (ARN), arn.se.
        </p>
      </Section>
    </LegalLayout>
  )
}
