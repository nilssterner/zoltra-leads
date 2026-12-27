import type { Metadata } from 'next'
import Link from 'next/link'
import LegalLayout, { Section } from '@/components/LegalLayout'

export const metadata: Metadata = { title: 'Integritetspolicy | Zoltra Leads' }

export default function IntegritetPage() {
  return (
    <LegalLayout title="Integritetspolicy">
      <Section title="Vem är ansvarig?">
        <p>
          Zoltra Handelsbolag, organisationsnummer 969804-6092, Siguldagatan, 521 40 Falköping, är personuppgiftsansvarig för behandlingen av uppgifter
          om dig som använder Zoltra. Du når oss på nils@zoltra.se. Fler uppgifter finns på <Link href="/kontakt">kontaktsidan</Link>.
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
          <li><strong>Innehåll du skapar:</strong> sökningar och deras resultat (sökhistorik), mejlförslag och dina redigeringar i historiken samt sparade leads med status och anteckningar.</li>
          <li><strong>Skydd mot flera gratiskonton:</strong> ett hashvärde av din normaliserade e-postadress, beräknat med en hemlig nyckel (HMAC) så att det inte kan jämföras mot listor med kända e-postadresser.</li>
          <li><strong>Introduktionserbjudande (upphört):</strong> erbjudandet gäller inte längre för nya abonnemang. För kunder som tecknade ett abonnemang med introduktionspris sparas ett hashvärde av e-postadressen och tidpunkten då erbjudandet utnyttjades, så att erbjudandet inte kunde användas mer än en gång.</li>
          <li><strong>Betalning och abonnemang:</strong> plan, abonnemangsstatus, betalda perioder, uppsägning och misslyckade betalningar, id-nummer hos Stripe för dig som kund och för abonnemanget, att du har bekräftat att du köper för ett företag, vilken version av abonnemangsvillkoren du godkände och när, samt belopp vid återbetalningar och tvister som hanteras manuellt.</li>
          <li><strong>Uppgifter du lämnar i betalningen:</strong> kortuppgifter, namn, faktureringsadress och momsregistreringsnummer anger du direkt hos Stripe. Zoltra tar inte emot och lagrar inte kortuppgifter.</li>
          <li><strong>Kontroll av köp:</strong> när du köper en betalplan och vid varje faktura hämtar Zoltra faktureringslandet från Stripe för att kontrollera att köparen är ett svenskt företag. Landet sparas inte. Saknas det eller är det inte Sverige registreras ett granskningsärende.</li>
          <li><strong>Granskningsärenden:</strong> ärendets typ (till exempel kontroll av faktureringsland, full återbetalning eller betalningstvist), tidpunkt, Stripes id för händelsen och abonnemanget, belopp och valuta vid återbetalningar och betalningstvister, beslut (godkänt eller avvisat), när beslutet fattades och vilken administratör (användar-id) som fattade det, om återbetalning och uppsägning har verifierats i Stripe, samt om och när aviseringsmejl har skickats och hur många försök som gjorts.</li>
          <li><strong>Auditlogg:</strong> för varje åtgärd i ett granskningsärende sparas vilken administratör (användar-id) som utförde den, åtgärden, ärendets nummer, miljön, resultatet och tidpunkten.</li>
          <li><strong>Felloggar:</strong> när ett tekniskt fel uppstår kan en fellogg hos vår driftleverantör innehålla uppgifter från förfrågan, till exempel innehållet i ett mejlförslag.</li>
        </ul>
      </Section>

      <Section title="Varför vi behandlar uppgifterna och med vilket stöd">
        <ul>
          <li><strong>För att tillhandahålla tjänsten enligt avtalet med dig</strong> (artikel 6.1 b i dataskyddsförordningen): konto, inloggning, företagsprofil, sökningar, mejlförslag, historik, sparade leads och krediter, samt för att administrera ditt abonnemang och ta betalt för det.</li>
          <li><strong>För säkerhet och för att förhindra missbruk</strong> (berättigat intresse, artikel 6.1 f): sessioner, IP-adresser och räknare i skyddet mot missbruk och för att begränsa kostnaderna för externa tjänster, felloggar och hashvärdet som hindrar att gratiskrediter tas ut flera gånger, och för tidigare köp hashvärdet som hindrade att introduktionserbjudandet användes flera gånger.</li>
          <li><strong>För att kunna visa vad som har avtalats</strong> (berättigat intresse, artikel 6.1 f): vilken version av abonnemangsvillkoren du godkände, att du bekräftade att du köper för ett företag, och uppgifter om återbetalningar och tvister.</li>
          <li>
            <strong>För att kontrollera köp och hantera återbetalningar och betalningstvister:</strong> faktureringsland,
            granskningsärenden, aviseringar om ärendena och auditloggen.
            {/* JURIST: rättslig grund för kontroll av köp, granskningsärenden, aviseringar och auditlogg är inte fastställd.
                Möjliga grunder att bedöma: avtal (6.1 b), berättigat intresse (6.1 f) och rättslig förpliktelse (6.1 c). */}
          </li>
          <li><strong>För att uppfylla rättsliga skyldigheter</strong> (artikel 6.1 c): bokföring av betalningar enligt bokföringslagen.</li>
        </ul>
        <p>Vi använder inte dina uppgifter för reklam och säljer dem inte.</p>
      </Section>

      <Section title="Uppgifter om företag och kontaktpersoner i sökresultat">
        <p>
          När du söker efter potentiella kunder hämtar Zoltra uppgifter om arbetsställen ur SCB:s företagsregister: namn,
          besöksadress, organisationsnummer, bransch och storleksklass. Efter sökningen hämtas telefonnummer och e-postadress som
          finns registrerade hos SCB. Arbetsställen med reklamspärr visas inte, spärrade telefonnummer och e-postadresser visas
          inte, och enskilda näringsidkare visas inte.
        </p>
        <p>
          Saknas telefonnummer eller e-postadress i registret kan Zoltra komplettera från företagets egen webbplats, men bara om
          webbplatsen kan kopplas till företaget. Webbplatsens robots.txt följs. Vi gissar eller konstruerar aldrig e-postadresser.
        </p>
        <p>
          Uppgifterna kommer från registret och från företagens webbplatser. De kan vara inaktuella eller felaktiga, och Zoltra
          kontrollerar dem inte utöver det som beskrivs här. Leads som sparades med en tidigare version av Zoltra kan innehålla
          uppgifter från Google Places, till exempel adress, telefonnummer, webbplats och betyg.
        </p>
        <p>
          Uppgifterna används för att visa sökresultat och skriva mejlförslag åt dig. Resultaten av dina sökningar, och de
          kontaktuppgifter som hämtas till dem, sparas i din sökhistorik så att du kan öppna dem igen. De sparas
          också om du själv sparar ett lead eller använder uppgifterna i ett mejlförslag som hamnar i din historik.
          Uppgifter från SCB:s företagsregister sparas i högst 28 dagar från att de först sparades, även om du sparar
          samma företag igen. Därefter tas de bort ur sökhistoriken och dina sparade leads (din status, dina anteckningar
          och din uppföljning finns kvar), och mejlförslag med en mottagare från registret raderas ur historiken.
        </p>
        <p>
          När du använder uppgifterna för att kontakta någon ansvarar du för att kontakten följer dataskyddsförordningen och
          marknadsföringslagen. Läs mer i <Link href="/villkor">användarvillkoren</Link>.
        </p>
      </Section>

      <Section title="Mottagare och leverantörer">
        <p>Vi delar uppgifter med leverantörer som behandlar dem för vår räkning och enligt våra instruktioner:</p>
        <ul>
          <li><strong>Anthropic:</strong> AI-tjänst som tar emot din företagsprofil, ditt erbjudande, dina inställningar och de instruktioner du själv skriver, för att ta fram mejlförslag. Uppgifter från SCB:s företagsregister om det företag du skriver till skickas inte till Anthropic: mottagarens namn sätts in i mejlet först efteråt, hos Zoltra.</li>
          <li><strong>SCB:</strong> tar emot den kommun och de branscher du söker efter, men inga uppgifter om dig.</li>
          <li><strong>Stripe:</strong> hanterar betalningar och abonnemang. Stripe tar emot din e-postadress och ett id för ditt konto från oss, och de uppgifter du själv anger i betalningen. Zoltra hämtar från Stripe faktureringsland samt uppgifter om fakturor, betalningar, återbetalningar och betalningstvister för att kontrollera köp. Stripe behandlar vissa uppgifter som självständigt personuppgiftsansvarig, till exempel för att förhindra bedrägerier och uppfylla egna lagkrav. Läs mer i Stripes integritetspolicy.</li>
          <li><strong>Vercel:</strong> driftleverantör för webbplatsen och servrarna, inklusive felloggar.</li>
          <li><strong>Neon:</strong> databasen där konto och övriga uppgifter lagras.</li>
          <li><strong>Resend:</strong> skickar e-post: bekräftelse av e-postadress, lösenordsåterställning, meddelande om att ett köp kontrolleras och aviseringar om granskningsärenden till Zoltras administratör. Aviseringarna till administratören innehåller ärendets nummer och typ men inte dina kontaktuppgifter.</li>
          {/* JURIST: bekräfta personuppgiftsbiträdesavtal med Vercel, Neon och Resend, och vilka regioner som används för lagring. */}
        </ul>
        <p>
          När Zoltra letar efter en e-postadress hämtas företagets egen webbplats från våra servrar. Webbplatsen ser då en
          förfrågan från Zoltra, men inga uppgifter om dig.
        </p>
      </Section>

      <Section title="Överföring utanför EU/EES">
        <p>
          {/* JURIST: verifiera för varje leverantör var uppgifterna lagras och vilken överföringsmekanism som gäller (anslutning
              till EU-US Data Privacy Framework eller standardavtalsklausuler) innan konkreta påståenden görs. Neons och Resends
              lagringsregion är inte verifierad. */}
          Anthropic, Stripe, Vercel, Neon och Resend är amerikanska företag eller ingår i amerikanska koncerner och kan behandla uppgifter i USA. Sådana överföringar ska ha stöd i
          dataskyddsförordningen, till exempel genom EU-kommissionens beslut om adekvat skyddsnivå för organisationer som är
          anslutna till EU-US Data Privacy Framework eller genom EU-kommissionens standardavtalsklausuler.
        </p>
      </Section>

      <Section title="Hur länge vi sparar uppgifterna">
        <ul>
          <li>Kontouppgifter, företagsprofil, inställningar, historik och sparade leads sparas så länge du har ett konto, med undantag för uppgifter från SCB:s företagsregister (nedan).</li>
          <li>Historiken innehåller högst dina 50 senaste mejlgenereringar. Äldre poster raderas automatiskt.</li>
          <li>Sökhistoriken innehåller högst dina 20 senaste sökningar och raderas automatiskt efter 28 dagar. Du kan radera en sökning själv när som helst.</li>
          <li>
            Uppgifter från SCB:s företagsregister i sparade leads och i mejlhistoriken tas bort automatiskt senast 28 dagar efter
            att de först sparades. Dina egna uppgifter om ett sparat lead – status, anteckningar och uppföljningsdatum – finns
            kvar. Raderade uppgifter finns kvar i databasens återställningshistorik i högst sex timmar.
            {/* JURIST: SCB:s lagringsvillkor (högst 30 dagar) är uppgift från ägaren och inte skriftligt verifierat i repot. Kontrollera också att återställningshistorikens längd stämmer för Production (Neon). */}
          </li>
          <li>En inloggningssession gäller i högst 30 dagar. Länkar för att bekräfta e-postadress gäller i 24 timmar och länkar för lösenordsåterställning i en timme.</li>
          <li>Uppgifter i skyddet mot för många förfrågningar (IP-adress och konto-id) rensas bort när de är äldre än ett dygn. Räknare för sökningar och AI-anrop per dag rensas bort när de är äldre än sju dagar.</li>
          <li>Hur länge felloggar sparas beror på driftleverantörens inställningar.</li>
          <li>Uppgifter om plan, abonnemang och godkända abonnemangsvillkor sparas så länge du har ett konto.</li>
          <li>
            Granskningsärenden och auditloggen raderas i dag inte automatiskt.
            {/* JURIST: lagringstid för granskningsärenden, aviseringsstatus och auditlogg ska beslutas (och sedan genomföras i koden). */}
          </li>
          <li>Kvitton och betalningsuppgifter som är räkenskapsinformation sparas hos Stripe och i vår bokföring så länge bokföringslagen kräver.</li>
          <li>Hashvärdet av din e-postadress sparas även efter att kontot raderats, för att hindra att gratiskrediter tas ut igen. Efter raderingen är det inte längre kopplat till ditt konto.</li>
          <li>Har du utnyttjat det tidigare introduktionserbjudandet sparas hashvärdet och tidpunkten även efter att kontot raderats, för att hindra att erbjudandet används igen. Efter raderingen är det inte längre kopplat till ditt konto.</li>
        </ul>
        <p>
          När du raderar ditt konto tas kontot och alla uppgifter som är kopplade till det bort direkt från Zoltra, med undantag
          för hashvärdena ovan, granskningsärenden och auditloggen. I granskningsärendena tas kopplingen till ditt konto bort,
          men ärendets typ, belopp, beslut och Stripes id för händelsen och abonnemanget finns kvar, så att betalningen kan följas
          upp i Stripe och i bokföringen. Uppgifter i skyddet mot missbruk rensas enligt tiderna ovan.
        </p>
        <p>
          Kontoraderingen tar inte bort uppgifter hos Stripe. Om du har haft en betalplan finns uppgifter om dig som kund, dina
          betalningar och kvitton kvar hos Stripe, för vår bokföring och enligt Stripes egna lagringsregler. Kontakta
          nils@zoltra.se om du vill att vi begär radering av uppgifter som inte längre behöver sparas.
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
          I Zoltra kan du själv ändra din företagsprofil, ta bort sparade leads, radera sökningar och rensa din historik. Under ditt konto kan du
          ladda ner en kopia av dina uppgifter i JSON-format och radera kontot. Båda kräver att du anger ditt lösenord.
          Uppgifter som Zoltra har hämtat från SCB:s företagsregister ingår inte i kopian; dina egna uppgifter om dina sparade
          leads, till exempel status och anteckningar, ingår. Har du ett abonnemang som inte har avslutats kan kontot raderas
          först när abonnemanget har upphört.
          {/* JURIST: bedöm om undantaget för SCB-uppgifter i exporten och väntetiden för radering under ett uppsagt abonnemang är förenliga med rätten till dataportabilitet och radering. */}
          Övriga begäranden skickar du till nils@zoltra.se.
        </p>
        <p>
          Om du är missnöjd med hur vi behandlar dina uppgifter kan du lämna klagomål till Integritetsskyddsmyndigheten (IMY),
          imy.se.
        </p>
      </Section>

      <Section title="Till dig som är kontaktperson hos ett företag">
        <p>
          Om ditt företag finns i SCB:s företagsregister kan dess uppgifter visas för användare av Zoltra som söker efter
          potentiella kunder. Om en e-postadress till dig är registrerad hos SCB för arbetsstället, eller står på företagets
          webbplats, kan även den visas. Källan är SCB:s företagsregister och företagets egen webbplats. Spärrar för reklam,
          telefon och e-post som är registrerade hos SCB följs.
        </p>
        <p>
          Vi behandlar uppgifterna med stöd av berättigat intresse: att göra det möjligt för användare att hitta relevanta
          företag att kontakta. Du har rätt att invända. Kontakta oss på nils@zoltra.se, så tar vi ställning till din
          begäran. Om en användare kontaktar dig ansvarar användaren för den kontakten.
        </p>
      </Section>

      <Section title="Frågor om personuppgifter">
        <p>
          Frågor om hur vi behandlar personuppgifter och begäranden enligt dataskyddsförordningen skickar du till
          nils@zoltra.se. Skriv gärna "Personuppgifter" i ämnesraden.
        </p>
      </Section>

      <Section title="Cookies">
        <p>Zoltra använder endast nödvändiga cookies. Läs mer på sidan om <Link href="/cookies">cookies</Link>.</p>
      </Section>
    </LegalLayout>
  )
}
