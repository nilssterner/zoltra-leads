# Underlag för juridisk granskning – Zoltra Leads

Underlaget gäller kod och dokument på grenen `stripe-preview` (commit 598bde9) per 19 december 2026.

Avsnitten är märkta så här:

- **Fakta** är verifierat mot koden eller dokumenten.
- **Fråga** är något som kräver juristens bedömning.

Underlaget innehåller inga juridiska slutsatser.

## 1. Tjänsten

Zoltra Leads är en svensk B2B-SaaS-tjänst för att hitta potentiella kunder.

- **Sökning.** Användaren söker arbetsställen i SCB:s företagsregister efter kommun och bransch. Arbetsställen med reklamspärr visas inte, och inte heller enskilda näringsidkare.
- **Kontaktuppgifter.** Telefonnummer och e-postadress hämtas från SCB. Saknas de kan de kompletteras från företagets egen webbplats.
- **Mejlförslag.** En AI-tjänst (Anthropic) skriver mejlförslag utifrån användarens företagsprofil.
- **Abonnemang.**
  - Gratisplanen heter Free. Betalplanerna Pro och Premium är månadsabonnemang via Stripe och säljs endast till svenska företag.
  - Priserna anges exklusive moms, och svensk moms på 25 % läggs till.
  - Inga rabatter. Ett tidigare introduktionserbjudande (20 % de två första månaderna) har upphört 2026-12-21 och gäller inte nya abonnemang.

## 2. Företagsuppgifter och dokument

| | |
|---|---|
| Företag | Zoltra Handelsbolag |
| Organisationsnummer | 969804-6092 |
| Momsregistreringsnummer | SE969804609201 |
| Adress | Siguldagatan, 521 40 Falköping, Sverige *(gatunummer saknas – ska bekräftas)* |
| E-post | nils@zoltra.se |

| Dokument | Sökväg | Version / senast uppdaterad |
|---|---|---|
| Användarvillkor | `/villkor` | 2026-11-02 / 5 december 2026 |
| Integritetspolicy | `/integritet` | 2026-12-05 / 5 december 2026 |
| Abonnemangsvillkor | `/abonnemangsvillkor` | 2026-12-21 / 21 december 2026 |
| Cookies | `/cookies` | – / 1 november 2026 |
| Kontakt | `/kontakt` | – / 5 december 2026 |

**Fakta**

- Användarvillkoren ändrades 5 december 2026, då adressen lades till. Versionsnumret höjdes inte.
- Alla sidor visar en markering om att texten är ett utkast (`LEGAL_DRAFT`). Den tas bort efter granskningen.
- Interna granskningsmarkeringar finns i källkoden (`JURIST:`) men visas inte på sidorna.

**Att granska tillsammans med underlaget**

1. Användarvillkor (`app/villkor/page.tsx`)
2. Integritetspolicy (`app/integritet/page.tsx`)
3. Abonnemangsvillkor (`app/abonnemangsvillkor/page.tsx`)
4. Cookiepolicy (`app/cookies/page.tsx`)
5. Kontaktsida med företagsuppgifter (`app/kontakt/page.tsx`)
6. Texten i köprutan med de tre kryssrutorna (`components/CheckoutPanel.tsx`)
7. Texten om godkännande vid registrering (`components/AuthModal.tsx`)
8. SCB:s användarvillkor för företagsregistret. Dessa finns inte i koden, Zoltra hämtar dem från SCB.

## 3. Prioriterade frågor

### A. Före lansering

**A1. Rättslig grund för kontroll av köp**

- *Fakta:*
  - Vid köp och vid varje faktura hämtas faktureringslandet från Stripe. Landet sparas inte.
  - Avviker landet skapas ett granskningsärende, och betalplanen pausas så att Free gäller under kontrollen.
  - Administratörens åtgärder skrivs i en auditlogg som inte kan ändras.
  - Kunden och administratören aviseras via e-post.
  - Integritetspolicyn anger i dag ingen rättslig grund för detta.
- *Fråga:* Vilken rättslig grund gäller för kontroll av köp, granskningsärenden, aviseringar och auditlogg: avtal (6.1 b), berättigat intresse (6.1 f) eller rättslig förpliktelse (6.1 c)? Krävs en intresseavvägning?

**A2. Lagringstider**

- *Fakta:*
  - Granskningsärenden, aviseringsstatus och auditlogg raderas inte automatiskt i dag. Policyn säger det uttryckligen.
  - Auditloggen är skyddad i databasen mot ändring och radering. En lagringstid kräver därför en databasmigrering.
- *Fråga:* Vilka lagringstider ska gälla för granskningsärenden, auditloggen och betalningsuppgifter? Är bokföringslagen tillämplig på någon av dem?

**A3. Personuppgiftsbiträden och tredjelandsöverföring**

- *Fakta:* Leverantörerna är Anthropic (AI), Stripe (betalning), Vercel (drift och felloggar), Neon (databas) och Resend (e-post). Policyn anger att alla fem är amerikanska företag.
- *Fakta:* Följande har inte verifierats och bekräftas inte i det här underlaget:
  - personuppgiftsbiträdesavtal,
  - lagringsregioner,
  - överföringsmekanismer.
- *Fråga:* Vilka avtal och vilken dokumentation krävs per leverantör? Hur ska överföringen beskrivas i policyn?

**A4. Ångerrätt**

- *Fakta:*
  - Villkoren anger att ångerrätt inte finns eftersom betalplanerna endast säljs till företag.
  - Köparen kryssar i tre rutor:
    - att köpet görs för ett svenskt företag, uttryckligen inklusive enskild firma,
    - att abonnemangsvillkoren godkänns,
    - att abonnemanget börjar gälla direkt.
  - Den sista rutan är skriven som en bekräftelse av när abonnemanget startar, inte som att köparen avstår från ångerrätten.
- *Fråga:*
  - Håller formuleringen för enskilda firmor och för befintliga konsumentkunder?
  - Behövs rutan om direkt start, och är den rätt formulerad?

**A5. Köpgranskning, återbetalning och tvist**

- *Fakta:*
  - **Återbetalningar:**
    - Vid ett avvisat köp återbetalas hela beloppet manuellt, inklusive moms.
    - Vid full återbetalning pausas betalplanen och Free gäller medan ärendet kontrolleras. Delvis återbetalning pausar inte planen.
  - **Betalningstvister:**
    - En öppen eller förlorad tvist pausar planen.
    - En vunnen tvist återaktiverar planen först efter administratörens godkännande.
  - **Besked:** Målet är besked inom två arbetsdagar. Villkoren anger att det inte är en garanterad tidsfrist.
  - Villkoren anger ingen tidpunkt för återbetalningen.
- *Fråga:*
  - Krävs en tidsfrist för återbetalning, eller regler om ränta?
  - Får Zoltra säga upp avtalet vid återbetalning eller tvist?
  - Får avgifter tas ut?
  - Är det godtagbart att betalplanen pausas under kontrollen, och räcker ett mål utan garanti?

**A6. SCB:s användarvillkor och vidareförmedling av kontaktuppgifter**

- *Fakta:*
  - Tjänsten visar namn, adress, organisationsnummer, bransch, telefonnummer och e-postadress ur SCB:s företagsregister för sina användare.
  - Uppgifterna sparas i sökhistoriken i 30 dagar, i sparade leads och i kontoexporten.
  - Under resultaten visas texten "Källa: SCB:s allmänna företagsregister. Egen bearbetning av Zoltra."
  - Reklamspärrar respekteras. Okända spärrkoder räknas som spärrade.
  - Licensstatus i koden är "muntligt godkänd". Ägaren uppger ett muntligt godkännande från SCB (2026-11-05). Det finns inget skriftligt godkännande, och SCB:s användarvillkor har inte gåtts igenom mot tjänsten (se `docs/scb-integration.md`).
- *Fråga:*
  - Tillåter SCB:s villkor att uppgifterna visas, sparas och exporteras i en kommersiell SaaS-tjänst?
  - Tillåter de att uppgifter om enskilda företag skickas till en extern AI-tjänst?
  - Räcker källhänvisningen?
  - Krävs skriftligt godkännande eller ett avtal med SCB före lansering?

**A7. Kontaktpersoner: GDPR och marknadsföringsregler**

- *Fakta:*
  - Sökresultaten kan innehålla e-postadresser och telefonnummer som går till namngivna personer. Uppgifterna kommer från SCB eller från företagens egna webbplatser.
  - Enskilda näringsidkare visas inte.
  - Integritetspolicyn har ett avsnitt riktat till kontaktpersoner som nämner rätten att invända.
  - Enligt användarvillkoren ansvarar användaren för att kontakten följer dataskyddsförordningen och marknadsföringslagen.
- *Fråga:*
  - Uppfyller Zoltra informationsskyldigheten mot kontaktpersonerna, särskilt när uppgifterna inte samlats in från personen själv?
  - Vilken rättslig grund gäller för Zoltras behandling, och för användarens?
  - Hur fördelas ansvaret mellan Zoltra och användaren: personuppgiftsansvarig, gemensamt ansvar eller biträde?
  - Räcker villkoren och informationen om reglerna för e-post- och telefonmarknadsföring till företag?

**A8. Företagets adress**

- *Fakta:* Gatuadressen "Siguldagatan, 521 40 Falköping" saknar nummer. Den används på fem ställen: villkor, integritetspolicy, abonnemangsvillkor, kontaktsidan och sidfoten.
- *Fråga:* Är adressen korrekt och tillräcklig för avtalsparten och för den personuppgiftsansvarige?

### B. Bör avgöras

**B1. Stripe-id och betalningsuppgifter efter kontoradering.** Se avsnitt 4.

- *Fakta:*
  - Granskningsärenden sparas utan koppling till kontot, men med Stripes id för händelse och abonnemang samt belopp.
  - Hos Stripe finns kunden kvar med e-postadress och betalningsuppgifter. Stripe-id gör det därför möjligt att identifiera personen.
  - Uppgifterna är alltså pseudonymiserade, inte anonyma, och kan utgöra personuppgifter.
- *Fråga:* Får uppgifterna sparas efter radering? I så fall hur länge, på vilken grund, och ska Zoltra radera eller begränsa uppgifterna hos Stripe?

**B2. Godkännande av integritetspolicyn**

- *Fakta:* Vid registrering sparas att användaren har godkänt både användarvillkoren och integritetspolicyn.
- *Fråga:* Ska integritetspolicyn i stället bara tillhandahållas som information?

**B3. Ändrade villkor**

- *Fakta:* Godkänd version sparas vid registrering och vid köp. Det finns ingen funktion som meddelar eller ber befintliga användare att godkänna nya villkor.
- *Fråga:* Hur ska ändringar kommuniceras? När är en ändring så väsentlig att versionen ska höjas?

### C. Kan vänta

**C1. Dataexport**

- *Fakta:* Användaren kan ladda ner sina uppgifter i JSON-format. Exporten innehåller konto, profil, innehåll, abonnemang med Stripe-id, granskningsärenden och åtgärder på egna ärenden. Administratörens id ingår inte.
- *Fråga:* Uppfyller exporten rätten till tillgång och dataportabilitet?

## 4. Kontoradering (fakta)

- **Förutsättning.** Kontot kan inte raderas så länge ett betalt abonnemang löper utan att vara uppsagt.
- **Det som raderas.** Raderingen sker direkt i en transaktion. Den omfattar konto, sessioner, profil, sökningar, historik, leads, krediter, abonnemangsrad och godkännanden.
- **Det som sparas utan koppling till kontot:**
  - ett HMAC-hashvärde av e-postadressen, som skydd mot flera gratiskonton och, för köp gjorda medan introduktionserbjudandet gällde, mot att det utnyttjades igen;
  - granskningsärenden med typ, belopp, valuta, beslut och Stripes id för händelse och abonnemang. Kontokopplingen sätts till NULL;
  - auditloggen, som bara innehåller administratörens id, åtgärd, ärendenummer och tidpunkt.
- **Hos Stripe** tar Zoltra inte bort kunduppgifterna. Via Stripes id kan uppgifterna i granskningsärendena fortfarande kopplas till en person, och de kan därför utgöra personuppgifter (se B1).

## 5. Tekniska skydd och möjliga kodändringar

**Befintliga skydd (fakta)**

- Lösenord lagras som hash. Kortuppgifter hanteras endast av Stripe.
- Ett avvisat köp ger aldrig betalda förmåner. Beslut och Stripe-verifiering kan inte ändras i efterhand.
- **Administratörsåtgärder:**
  - kräver lösenord och särskild behörighet,
  - skrivs i en auditlogg som bara kan utökas,
  - innebär inga automatiska återbetalningar eller uppsägningar.
- **⚠ Ska verifieras:** "Loggar och aviseringar innehåller inga personuppgifter utöver användar-id" stämmer bara för granskningsflödets egna loggar och för aviseringarna till administratören.
  - Aviseringen till kunden skickas till kundens e-postadress.
  - Enligt integritetspolicyn kan felloggar hos Vercel innehålla uppgifter från förfrågan, till exempel innehållet i ett mejlförslag.
  - Påståendet har inte granskats för alla loggar.
- Sökhistoriken raderas efter 30 dagar. Mejlhistoriken begränsas till de 50 senaste posterna.

**Juridiska beslut som kan kräva kodändringar**

| Beslut | Konsekvens i koden |
|---|---|
| Lagringstid för granskningsärenden och auditlogg | Ny databasmigrering och automatisk rensning |
| Annan hantering av Stripe-id efter radering | Ändrad raderingslogik, eventuellt radering hos Stripe |
| Krav på nytt godkännande vid villkorsändring | Nytt flöde för meddelande och godkännande |
| Ändrade köprutor eller ångerrättstext | Ändring i köpflödet och sparat samtycke |
| Tidsfrist för återbetalning | Påminnelse eller eskalering i administrationen |
| Ändrad rättslig grund eller ändrade policytexter | Ny dokumentversion och ändrad text, ingen logik |

## 6. Frågor till juristen

1. Vilken rättslig grund gäller för kontroll av köp, granskningsärenden, aviseringar och auditlogg (A1)?
2. Vilka lagringstider ska gälla för granskningsärenden, auditlogg och betalningsuppgifter (A2)?
3. Vilka biträdesavtal och vilka överföringsmekanismer krävs per leverantör, och hur ska de beskrivas (A3)?
4. Håller texten om att ångerrätt saknas, inklusive för enskilda firmor? Är rutan om direkt start rätt utformad (A4)?
5. Behövs tidsfrist eller ränta vid återbetalning? Får Zoltra säga upp avtalet vid återbetalning eller tvist? Är det godtagbart att planen pausas under kontrollen (A5)?
6. Tillåter SCB:s villkor kommersiell visning, lagring, export och AI-bearbetning av registeruppgifterna? Krävs skriftligt godkännande (A6)?
7. Uppfyller Zoltra informationsskyldigheten mot kontaktpersoner? Vilken rättslig grund gäller, hur fördelas ansvaret mellan Zoltra och användaren, och räcker villkoren om marknadsföringsregler (A7)?
8. Är gatuadressen korrekt och tillräcklig (A8)?
9. Får Stripe-id och betalningsuppgifter sparas efter kontoradering? I så fall hur länge, och ska de raderas hos Stripe (B1)?
10. Ska integritetspolicyn godkännas eller bara tillhandahållas (B2)?
11. Hur ska villkorsändringar kommuniceras, och när ska versionen höjas (B3)?
12. Uppfyller dataexporten rätten till tillgång och dataportabilitet (C1)?
13. Kan utkastmarkeringen tas bort efter eventuella ändringar?

## 7. Status 22 december 2026 och checklista inför lansering

### Förändringar sedan underlaget skrevs (fakta)

- **Introduktionserbjudandet har upphört** (2026-12-21). Nya köp får aldrig rabatt. Abonnemangsvillkoren har version
  2026-12-21 med avsnittet "Rabatter" och en ny `JURIST`-kommentar om meningen om tidigare tecknade rabattabonnemang.
- **Integritetspolicyn (2026-12-05) beskriver fortfarande erbjudandet** som om det gällde nya köp (punkterna
  "Introduktionserbjudande", "För säkerhet och för att förhindra missbruk" och raderingspunkten om erbjudandet).
  Uppgifterna (`intro_offer_claims`) finns kvar för köp som redan gjorts, så texten får inte bara strykas.
- **Driftloggar** (`lib/log.ts`) är strukturerade och rensas från e-postadresser, nycklar och Stripe-id. Policyns
  punkt om felloggar hos driftleverantören stämmer fortfarande, eftersom plattformens egna loggar kan innehålla
  uppgifter från förfrågan.
- **Gmail och Outlook** är avstängda i koden. Exporten innehåller fortfarande eventuella äldre kopplingar.
- **Leadkälla:** policyn säger att Google Places bara gäller äldre leads. Det stämmer bara om `ZOLTRA_LEAD_SOURCE=scb`
  i Production. **Ska verifieras i Vercel.**

### Textförslag (kräver beslut och ny version av integritetspolicyn)

> **Introduktionserbjudande (upphört):** erbjudandet gäller inte längre för nya abonnemang. För kunder som tecknade
> ett abonnemang med introduktionspris sparas ett hashvärde av e-postadressen och tidpunkten då erbjudandet
> utnyttjades, så att erbjudandet inte kunde användas mer än en gång.

Säkerhetspunkten: ersätt "…hashvärdena som hindrar att gratiskrediter eller introduktionserbjudandet tas ut flera
gånger" med "…hashvärdet som hindrar att gratiskrediter tas ut flera gånger, och för tidigare köp hashvärdet som
hindrade att introduktionserbjudandet användes flera gånger".

Om Production saknar sådana uppgifter (skrivskyddat räkneanrop av `intro_offer_claims`, kräver godkännande) kan
punkterna i stället strykas helt.

### SCB – tillstånd som ska verifieras skriftligt

Se `docs/scb-integration.md`, "Måste verifieras manuellt". Kort:
1. Visning, lagring (sökhistorik 30 dagar, sparade leads) och export för Zoltras användare i en kommersiell SaaS.
2. Att uppgifter om företag skickas till Anthropic för mejlförslag (koden skickar i dag inga SCB-uppgifter dit).
3. Krav på källhänvisning (visas i dag) och licensen för API-datan.
4. Om API-nyckeln får användas av en server som betjänar många användare.
5. Reklamspärrens innebörd för en prospekteringstjänst.
Det muntliga godkännandet (2026-11-05) är inte skriftligt och räcker inte som underlag.

### Prioriterad checklista

**Blockerar lansering – kräver beslut av jurist eller ansvarig person**
1. Rättslig grund och lagringstider för köpkontroll, granskningsärenden, aviseringar och auditlogg (A1, A2).
2. Biträdesavtal och överföringsmekanism för Anthropic, Stripe, Vercel, Neon och Resend (A3).
3. SCB:s villkor och skriftligt tillstånd (A6, ovan).
4. Kontaktpersoner: informationsskyldighet, rättslig grund, ansvarsfördelning, marknadsföringsregler (A7).
5. Ångerrätt, återbetalning och tvist (A4, A5).
6. Företagets adress (A8).
7. Ny version av integritetspolicyn för introduktionserbjudandet (textförslag ovan).

**Bör avgöras före lansering**
8. Stripe-id efter kontoradering (B1), godkännande av integritetspolicyn (B2), villkorsändringar (B3).
9. Om meningen om tidigare rabattabonnemang i abonnemangsvillkoren behövs (ny `JURIST`-kommentar).

**Kan implementeras efter beslut**
- Lagringstider: migrering 29 med rensning av granskningsärenden och auditlogg (triggern tillåter i dag ingen radering).
- Ny version och text i integritetspolicyn, abonnemangsvillkoren och användarvillkoren, med nya hashar i testerna.
- Nytt godkännandeflöde för befintliga användare om B3 kräver det.
- Borttagning av `LEGAL_DRAFT` och `JURIST`-kommentarerna när granskningen är klar.
