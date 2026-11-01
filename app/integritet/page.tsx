import type { Metadata } from 'next'
import Link from 'next/link'
import LegalLayout, { Section } from '@/components/LegalLayout'

export const metadata: Metadata = { title: 'Integritetspolicy | Zoltra Leads' }

export default function IntegritetPage() {
  return (
    <LegalLayout title="Integritetspolicy">
      <Section title="Vem är ansvarig?">
        <p>
          Zoltra Handelsbolag, organisationsnummer 969804-6092, är personuppgiftsansvarig för behandlingen av uppgifter
          om dig som använder Zoltra. Du når oss på kontakt@zoltra.se. Fler uppgifter finns på <Link href="/kontakt">kontaktsidan</Link>.
        </p>
        <p>
          Policyn beskriver också hur vi behandlar uppgifter om företag och kontaktpersoner som visas när du söker efter
          potentiella kunder. Den sista delen riktar sig till dig som är kontaktperson hos ett sådant företag.
        </p>
      </Section>

      <Section title="Uppgifter om dig som användare">
        <ul>
          <li><strong>Konto:</strong> e-postadress, lösenord (lagras endast som hashvärde) och om e-postadressen är bekräftad.</li>
          <li><strong>Inloggning och sessioner:</strong> inloggningssessioner med IP-adress och uppgift om webbläsare.</li>
          <li><strong>Skydd mot missbruk:</strong> IP-adress och konto-id kopplat till hur många förfrågningar som görs inom en kort tid (till exempel inloggningsförsök, registreringar, sökningar och mejlförslag), en tillfällig markering medan en sökning eller ett mejlförslag pågår, samt antal sökningar och AI-anrop per konto och dag.</li>
          <li><strong>Företagsprofil:</strong> företagsnamn, vad du säljer, vilka kunder du vill nå och ort.</li>
          <li><strong>Användning:</strong> dina inställningar för mejlförslag, din plan, förbrukade krediter och antal sökningar.</li>
          <li><strong>Innehåll du skapar:</strong> sökningar, mejlförslag och dina redigeringar i historiken samt sparade leads med status och anteckningar.</li>
          <li><strong>Skydd mot flera gratiskonton:</strong> ett hashvärde av din normaliserade e-postadress, beräknat med en hemlig nyckel (HMAC) så att det inte kan jämföras mot listor med kända e-postadresser.</li>
          <li><strong>Felloggar:</strong> när ett tekniskt fel uppstår kan en fellogg hos vår driftleverantör innehålla uppgifter från förfrågan, till exempel innehållet i ett mejlförslag.</li>
        </ul>
      </Section>

      <Section title="Varför vi behandlar uppgifterna och med vilket stöd">
        <ul>
          <li><strong>För att tillhandahålla tjänsten enligt avtalet med dig</strong> (artikel 6.1 b i dataskyddsförordningen): konto, inloggning, företagsprofil, sökningar, mejlförslag, historik, sparade leads och krediter.</li>
          <li><strong>För säkerhet och för att förhindra missbruk</strong> (berättigat intresse, artikel 6.1 f): sessioner, IP-adresser och räknare i skyddet mot missbruk och för att begränsa kostnaderna för externa tjänster, felloggar och hashvärdet som hindrar att gratiskrediter tas ut flera gånger.</li>
          <li><strong>För att uppfylla rättsliga skyldigheter</strong> (artikel 6.1 c), till exempel bokföring när betalplanerna har öppnat.</li>
        </ul>
        <p>Vi använder inte dina uppgifter för reklam och säljer dem inte.</p>
      </Section>

      <Section title="Uppgifter om företag och kontaktpersoner i sökresultat">
        <p>
          När du söker efter potentiella kunder hämtar Zoltra företagsuppgifter från Google Places: namn, adress, telefonnummer,
          webbplats, betyg, antal omdömen, position och länk till Google Maps. Om företagets webbplats anger en e-postadress kan
          Zoltra visa den. Vi gissar eller konstruerar aldrig e-postadresser.
        </p>
        <p>
          Uppgifterna används för att visa sökresultat, göra en relevansbedömning och skriva mejlförslag åt dig. De sparas
          bara om du själv sparar ett lead eller använder uppgifterna i ett mejlförslag som hamnar i din historik.
        </p>
        <p>
          När du använder uppgifterna för att kontakta någon ansvarar du för att kontakten följer dataskyddsförordningen och
          marknadsföringslagen. Läs mer i <Link href="/villkor">användarvillkoren</Link>.
        </p>
      </Section>

      <Section title="Mottagare och leverantörer">
        <p>Vi delar uppgifter med leverantörer som behandlar dem för vår räkning och enligt våra instruktioner:</p>
        <ul>
          <li><strong>Anthropic:</strong> AI-tjänst som tar emot din företagsprofil och uppgifter om det företag du skriver till, för att ta fram relevansbedömningar och mejlförslag.</li>
          <li><strong>Google:</strong> Google Places och Google Geocoding tar emot den ort och de branscher du söker efter.</li>
          <li><strong>Leverantörer av drift, databas och e-postutskick:</strong> lagrar uppgifterna och skickar e-post om bekräftelse av e-postadress och lösenordsåterställning.</li>
        </ul>
        <p>
          När Zoltra letar efter en e-postadress hämtas företagets egen webbplats från våra servrar. Webbplatsen ser då en
          förfrågan från Zoltra, men inga uppgifter om dig.
        </p>
      </Section>

      <Section title="Överföring utanför EU/EES">
        <p>
          Anthropic och Google är amerikanska företag och kan behandla uppgifter i USA. Sådana överföringar ska ha stöd i
          dataskyddsförordningen, till exempel genom EU-kommissionens beslut om adekvat skyddsnivå för organisationer som är
          anslutna till EU-US Data Privacy Framework eller genom EU-kommissionens standardavtalsklausuler.
        </p>
      </Section>

      <Section title="Hur länge vi sparar uppgifterna">
        <ul>
          <li>Kontouppgifter, företagsprofil, inställningar, historik och sparade leads sparas så länge du har ett konto.</li>
          <li>Historiken innehåller högst dina 50 senaste mejlgenereringar. Äldre poster raderas automatiskt.</li>
          <li>En inloggningssession gäller i högst 30 dagar. Länkar för att bekräfta e-postadress gäller i 24 timmar och länkar för lösenordsåterställning i en timme.</li>
          <li>Uppgifter i skyddet mot för många förfrågningar (IP-adress och konto-id) rensas bort när de är äldre än ett dygn. Räknare för sökningar och AI-anrop per dag rensas bort när de är äldre än sju dagar.</li>
          <li>Hur länge felloggar sparas beror på driftleverantörens inställningar.</li>
          <li>Hashvärdet av din e-postadress sparas även efter att kontot raderats, för att hindra att gratiskrediter tas ut igen. Efter raderingen är det inte längre kopplat till ditt konto.</li>
        </ul>
        <p>
          När du raderar ditt konto tas kontot och alla uppgifter som är kopplade till det bort direkt, med undantag för
          hashvärdet ovan. Uppgifter i skyddet mot missbruk rensas enligt tiderna ovan.
        </p>
      </Section>

      <Section title="Dina rättigheter">
        <p>Du har rätt att:</p>
        <ul>
          <li>få information om och en kopia av de uppgifter vi behandlar om dig,</li>
          <li>få felaktiga uppgifter rättade,</li>
          <li>få uppgifter raderade,</li>
          <li>begära att behandlingen begränsas,</li>
          <li>invända mot behandling som grundar sig på berättigat intresse,</li>
          <li>få ut uppgifter som du själv lämnat i ett maskinläsbart format (dataportabilitet).</li>
        </ul>
        <p>
          I Zoltra kan du själv ändra din företagsprofil, ta bort sparade leads och rensa din historik. Under ditt konto kan du
          ladda ner en kopia av dina uppgifter i JSON-format och radera kontot. Båda kräver att du anger ditt lösenord.
          Övriga begäranden skickar du till kontakt@zoltra.se.
        </p>
        <p>
          Om du är missnöjd med hur vi behandlar dina uppgifter kan du lämna klagomål till Integritetsskyddsmyndigheten (IMY),
          imy.se.
        </p>
      </Section>

      <Section title="Till dig som är kontaktperson hos ett företag">
        <p>
          Om ditt företag finns i Google Places kan dess uppgifter visas för användare av Zoltra som söker efter potentiella
          kunder. Om en e-postadress till dig står på företagets webbplats kan även den visas. Källan är Google Places och
          företagets egen webbplats.
        </p>
        <p>
          Vi behandlar uppgifterna med stöd av berättigat intresse: att göra det möjligt för användare att hitta relevanta
          företag att kontakta. Du har rätt att invända. Kontakta oss på kontakt@zoltra.se, så tar vi ställning till din
          begäran. Om en användare kontaktar dig ansvarar användaren för den kontakten.
        </p>
      </Section>

      <Section title="Frågor om personuppgifter">
        <p>
          Frågor om hur vi behandlar personuppgifter och begäranden enligt dataskyddsförordningen skickar du till
          kontakt@zoltra.se. Skriv gärna "Personuppgifter" i ämnesraden.
        </p>
      </Section>

      <Section title="Cookies">
        <p>Zoltra använder endast nödvändiga cookies. Läs mer på sidan om <Link href="/cookies">cookies</Link>.</p>
      </Section>
    </LegalLayout>
  )
}
