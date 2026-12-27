# Underlag för juridisk granskning – Zoltra Leads

Underlaget gäller kod och dokument på grenen `stripe-preview` (först commit 598bde9, 19 december 2026; avsnitt 8 commit
1045a61, 23 december 2026). **Avsnitt 8 är det samlade underlaget att utgå från**; avsnitt 3–7 innehåller detaljerna.

Avsnitten är märkta så här:

- **Fakta** är verifierat mot koden eller dokumenten.
- **Fråga** är något som kräver juristens bedömning.
- **Förslag** är ett underlag för beslut, inte ett ställningstagande.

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
- Lagringstider: migrering 30 med rensning av granskningsärenden och auditlogg (triggern tillåter i dag ingen radering).
- Ny version och text i integritetspolicyn, abonnemangsvillkoren och användarvillkoren, med nya hashar i testerna.
- Nytt godkännandeflöde för befintliga användare om B3 kräver det.
- Borttagning av `LEGAL_DRAFT` och `JURIST`-kommentarerna när granskningen är klar.

## 8. Samlat underlag för juristen (23 december 2026)

### 8.1 Personuppgifter i Zoltra (fakta, kontrollerat mot databasen och koden)

Kolumnen "Ändamål" återger den nuvarande integritetspolicyn; den är inte en juridisk bedömning.

| Område | Uppgifter | Ändamål | Lagring i dag (fakta) | Förslag till lagringstid |
|---|---|---|---|---|
| Konto och inloggning | e-post, lösenordshash, sessioner med IP och webbläsare, bekräftelselänkar | avtal | konto: tills radering; session 30 dagar; länkar 24 h / 1 h | oförändrat |
| Företagsprofil, inställningar | företagsnamn, erbjudande, målgrupp, ort, ton | avtal | tills radering | oförändrat |
| Sökhistorik | sökningar och resultat inklusive kontaktuppgifter från SCB | avtal | 30 dagar, högst 20 per konto | oförändrat |
| Mejlhistorik | genererade och redigerade mejl, mottagarens namn | avtal | högst 50 per konto | oförändrat |
| Sparade leads | företag, kontaktuppgifter, status, anteckningar | avtal (kundens egna uppgifter) | tills kunden tar bort dem eller raderar kontot | **Fråga:** roll (biträde?) |
| Krediter och kostnadslogg | förbrukning, AI-kostnad per konto och månad | avtal, kostnadskontroll | tills radering (ingen gallring) | Förslag: 13 månader |
| Skydd mot missbruk | IP och konto-id i räknare, HMAC-hash av e-post | berättigat intresse | räknare 24 h; dagstak 7 dagar; hashar utan tidsgräns | **Fråga:** hashar utan tidsgräns? Förslag: 3 år |
| Introduktionserbjudandet (upphört) | HMAC-hash, tidpunkter | berättigat intresse (historik) | utan tidsgräns | Förslag: radering 1 mars 2029 |
| Abonnemang och köp | plan, status, perioder, Stripe-id, godkänd villkorsversion | avtal, rättslig förpliktelse (bokföring) | tills radering | **Fråga:** se 8.3 |
| Granskningsärenden och auditlogg | typ, belopp, beslut, Stripe-id, administratörens id | **saknas** (A1) | utan tidsgräns; auditloggen kan inte raderas | **Fråga + förslag:** se 8.3 |
| Invändningar från kontaktpersoner | hash av e-post/telefon, auditlogg för spärrlistan | respektera invändningar (se `docs/gdpr-invandningar.md`) | utan tidsgräns (behövs för att respektera invändningen) | oförändrat |
| SCB-kontroller av sparade leads | arbetsställets nummer, spärrkoder, tidpunkt | berättigat intresse | följer det sparade leadet | oförändrat |
| Driftloggar | utfall, typer, Stripe-händelse-id (rensade från personuppgifter) | säkerhet, drift | Vercel: 1 timme (Hobby) / 1 dygn (Pro) | oförändrat |
| Driftaviseringar | jobb, tid, miljö, felkategori (inga personuppgifter) | drift | i administratörens inkorg | oförändrat |

**Kontoradering (fakta):** kontot raderas direkt med allt kopplat innehåll, utom hashar (skydd mot missbruk), granskningsärenden
(kopplingen till kontot tas bort, Stripe-id finns kvar) och auditloggen. Radering spärras så länge ett Stripe-abonnemang inte
är avslutat (även uppsagt till periodens slut) – **Fråga:** är väntetiden förenlig med "utan onödigt dröjsmål"?

### 8.2 Leverantörer

| Leverantör | Personuppgifter som delas (fakta) | Avtal att hämta/verifiera | Överföring att bedöma |
|---|---|---|---|
| Anthropic | företagsprofil, erbjudande, instruktioner; i SCB-läget inga uppgifter om mottagaren | biträdesavtal/DPA, villkor om att data inte används för träning | USA |
| Stripe | e-post, konto-id, betalnings- och faktureringsuppgifter (anges hos Stripe) | DPA; Stripes roll (självständigt ansvarig för vissa delar?) | USA |
| Vercel | all trafik, driftloggar, felloggar | DPA; region för funktioner och loggar | USA |
| Neon | hela databasen | DPA; region för databasen | USA |
| Resend | e-postadresser och innehåll i systemmejl, aviseringar till administratören | DPA; region | USA |

**Fråga:** vilken överföringsmekanism gäller för var och en (t.ex. anslutning till EU–US Data Privacy Framework eller
standardavtalsklausuler), och räcker policyns nuvarande formulering? Inget av detta är verifierat.

### 8.3 Prioriterade beslut

**Jurist (blockerar lansering)**
1. Rättslig grund för köpkontroll, granskningsärenden, aviseringar och auditlogg (A1).
2. Lagringstider för granskningsärenden och auditlogg (A2). **Förslag att bedöma:** (a) 7 år efter utgången av det
   kalenderår ärendet avslutades, om ärendena räknas som räkenskapsinformation; (b) 3 år efter avslut annars.
3. Biträdesavtal och överföringar för de fem leverantörerna (A3, 8.2).
4. Kontaktpersoner: informationsskyldighet, rättslig grund, ansvarsfördelning, marknadsföringsregler (A7), och om Zoltra
   är personuppgiftsbiträde för kundens sparade leads (då krävs ett biträdesavtal i villkoren).
5. Ångerrätt, återbetalning och tvist (A4, A5); radering under uppsagt abonnemang (8.1).
6. Ny version av integritetspolicyn (introduktionserbjudandet, avsnitt 7) och om befintliga användare ska godkänna nya
   villkor (B2, B3).

**SCB (blockerar lansering):** skriftligt besked, se `docs/scb-forfragan.md`.

**Ditt beslut**
- Företagets gatuadress (A8).
- Lagringstider som inte kräver jurist men ska beslutas: kostnadslogg, hashar för gratiskrediter, introduktionshistorik.
- Om CSV-export av Pipeline ska byggas efter SCB:s besked.

### 8.4 Textförslag för de juridiska sidorna (förslag, inte införda)

- **Integritetspolicyn, introduktionserbjudandet:** se avsnitt 7.
- **Integritetspolicyn, lagringstider** (efter beslut i 8.3): "Granskningsärenden och auditloggen sparas i [X år] efter att
  ärendet avslutats och raderas därefter automatiskt."
- **Integritetspolicyn, kontoradering:** "Har du ett abonnemang som inte har avslutats kan kontot raderas först när
  abonnemanget har upphört. Du kan säga upp abonnemanget när som helst under Hantera abonnemang."
- **Integritetspolicyn, driftaviseringar:** "Vid tekniska fel kan Zoltras administratör få ett meddelande om vilket jobb
  som misslyckades. Meddelandet innehåller inga personuppgifter."
- **Användarvillkoren, sparade leads** (om juristen bedömer Zoltra som biträde): hänvisning till ett biträdesavtal.

### 8.5 Tekniska åtgärder efter beslut

| Beslut | Åtgärd i koden |
|---|---|
| Lagringstid granskningsärenden/auditlogg | migrering 30 (triggern tillåter i dag ingen radering) och daglig rensning i cron |
| Lagringstid kostnadslogg, hashar, introduktionshistorik | rensning i den dagliga cron-körningen |
| Ny version av integritetspolicy/villkor | ny text, version i `lib/legal.ts`, ny hash i testerna |
| Nytt godkännande för befintliga användare | godkännandeflöde vid inloggning |
| Biträdesavtal i villkoren | ny text och version |
| Radering under uppsagt abonnemang tillåts | ändrad spärr i `app/api/account/delete` (Stripe-händelser registreras redan som `unlinked`) |
| SCB tillåter export | CSV-export av Pipeline med källans exportflagga |
| Granskningen klar | ta bort `LEGAL_DRAFT` och `JURIST`-kommentarerna |

## 9. SCB: besked och 30-dagarsgränsen (27 december 2026)

**Uppgift från ägaren (inte skriftligt verifierat i repot):** SCB har godkänt kommersiell användning av uppgifterna och
lagring i högst 30 dagar. **Ej verifierat:** skriftlig dokumentation av beskedet, export till kunder och
vidareförmedling. Frågorna 3, 5–8 i `docs/scb-forfragan.md` är därmed fortfarande öppna.

### Var SCB-uppgifter sparas (fakta, kontrollerat i koden)

| Plats | Innehåll från SCB | Lagring i dag | Uppfyller 30 dagar? |
|---|---|---|---|
| Sökhistorik (`lead_searches`) | sökresultat och kontaktuppgifter | raderas efter 30 dagar (`SEARCH_RETENTION_DAYS`), dagligen i cron och vid ny sökning | **Ja** |
| Kod-tabeller (minne) | SCB:s kodtabeller (bransch m.m.) | i serverns minne med kort giltighetstid | Ja (inga uppgifter om arbetsställen) |
| Sparade leads (`lead_contacts`, källa `scb`) | namn, adress, telefon, e-post, bransch, storleksklass, `contact_meta` | tills kunden tar bort leadet eller raderar kontot | **Nej** |
| Spärrkontroller (`scb_workplace_checks`) | arbetsställenummer, spärrkoder, kontrolltid | utan gallring, ingen koppling till konto | **Nej** (kontrolleras dagligen men raderas aldrig) |
| Mejlhistorik (`email_generations`) | mottagarens namn, e-post, webbplats och bransch i formulärdata | högst 50 poster per konto, utan tidsgräns | **Nej**, om uppgifterna kom från SCB |
| Kontoexport (JSON) | sparade leads och sökhistorik | kopia hos kunden | Utanför Zoltra – **fråga** om export (SCB fråga 3) |
| Driftloggar och aviseringar | inga SCB-uppgifter | – | Ja |

**Sökhistoriken i Production:** i dag påslagen genom `ZOLTRA_SEARCH_HISTORY_UNVERIFIED` (finns i Production). Utan
variabeln krävs `licenseStatus: 'bekräftad'` i `lib/leads/sources.ts`, alltså en kodändring som bara bör göras när
beskedet finns skriftligt. Gallringen efter 30 dagar gäller oavsett.

### Förslag (inte implementerat)

1. **Sparade leads från SCB:** efter 30 dagar från att uppgifterna hämtades tas SCB-fälten bort (namn, adress, telefon,
   e-post, bransch, storleksklass, `contact_meta`), medan kundens egna uppgifter (status, anteckningar, uppföljning) och
   arbetsställenumret behålls, så att leadet kan hämtas på nytt från SCB på kundens begäran. **Fråga till SCB:** räcker
   det att uppgifterna hämtas på nytt (till exempel i den dagliga kontrollen), eller gäller 30 dagar från första hämtning?
2. **Mejlhistorik:** mottagarfälten (`prospectName`, `prospectEmail`, `prospectWebsite`, `prospectIndustry`) rensas
   efter 30 dagar när leadet kom från SCB, eller hela historiken begränsas till 30 dagar.
3. **Spärrkontroller:** rader som inte längre hör till ett sparat SCB-lead, eller som inte kontrollerats på 30 dagar,
   raderas i den dagliga cron-körningen.
4. **Export:** SCB-uppgifter i exporten bara om SCB godkänner export; annars utelämnas de (källans `export`-flagga).
5. **Tester:** gallring efter exakt 30 dagar för varje plats ovan, att kundens egna fält finns kvar, att ett rensat
   lead visas begripligt i Pipeline, och att exporten följer källans flagga.
6. **Migrering:** troligen behövs en kolumn för när SCB-uppgifterna hämtades (`scb_fetched_at`) i `lead_contacts` –
   kräver godkännande (databasändring).

## 10. Teknisk plan: SCB-uppgifter högst 30 dagar (27 december 2026; implementerad lokalt, se 10.1)

**Krav (uppgift från ägaren):** lagring i högst 30 dagar. **Försiktiga antaganden** tills SCB svarat skriftligt:
30 dagar räknas från **första** lagringen; en ny hämtning (daglig kontroll, nytt sparande) förlänger **inte** tiden;
export och vidareförmedling är inte tillåtna. **Status i Production:** `ZOLTRA_SEARCH_HISTORY_UNVERIFIED` är enligt
ägaren borttagen, så sökhistoriken sparas inte i Production efter nästa deploy förrän `licenseStatus` ändras till
`bekräftad` (kräver skriftligt besked).

**Gräns med marginal:** Neon behåller raderade data i sin återställningshistorik (tid enligt plan – **verifieras**).
Rensning sker därför senast dag 30 minus historikens längd (till exempel dag 23 vid 7 dagar), för både sökhistorik och
sparade leads. `SEARCH_RETENTION_DAYS` sänks på samma sätt.

### Migrering 29 (planerad, kräver godkännande)
- `lead_contacts.scb_stored_at TIMESTAMPTZ` – sätts vid första sparandet av ett SCB-lead och ändras aldrig.
  Befintliga SCB-leads får `created_at` (konservativt: tiden de först sparades).
- `lead_contacts.scb_purged_at TIMESTAMPTZ` – när SCB-fälten togs bort (spårbarhet utan registeruppgifter).
- `email_generations.prospect_purge_after TIMESTAMPTZ` – för poster där mottagaren kom från SCB; befintliga poster utan
  källa behandlas konservativt som SCB (mottagarfälten rensas efter samma gräns).
- Additiv, kan köras igen, inga befintliga värden ändras av migreringen. (Lagringstider för granskningsärenden blir
  migrering 30.)

### Kod (berörda filer)
- `app/api/leads/route.ts`: sätt `scb_stored_at` vid första sparandet; `ON CONFLICT` får inte återställa tiden eller
  fylla i rensade fält.
- `lib/leads/scbRetention.ts` (ny): rensar SCB-fälten i sparade leads (namn, adress, telefon, e-post, webbplats, bransch,
  storleksklass, `contact_meta`, arbetsställenumret i `place_id`) och mottagarfälten i mejlhistoriken; raderar
  `scb_workplace_checks` utan kvarvarande SCB-lead. Kundens status, anteckningar och uppföljning behålls.
- `app/api/cron/scb-recheck/route.ts` och `billing-sync`: kör rensningen dagligen (båda, så att en utebliven körning
  inte räcker för att överskrida gränsen); fel ger `cron_step` och A4-avisering.
- `lib/leads/scbRecheck.ts`: kontrollerar bara leads som inte är rensade och ändrar aldrig `scb_stored_at`.
- `lib/leads/sources.ts`: `export: false` för SCB tills export är godkänd; `lib/account.ts` följer flaggan.
- `components/outreach/PipelineView.tsx` och `SavedLeadDetails.tsx`: visar "Uppgifterna från SCB har tagits bort
  efter 30 dagar" och behåller kundens egna fält.
- Integritetspolicyn och användarvillkoren: ny text och version (kräver jurist).

### Tester (förslag)
Gräns exakt före och efter dagen; befintliga leads utan tidsstämpel; nytt sparande och daglig kontroll förlänger inte
tiden; rensade leads behåller status, anteckningar och uppföljning; mejlhistorik med och utan SCB-mottagare;
`scb_workplace_checks` rensas; exporten utan SCB-fält; cron-fel ger avisering och nästa körning tar igen; idempotent
körning två gånger samma dag.

### Risker
- Befintliga leads äldre än gränsen rensas vid första körningen – kunden behöver informeras före lansering.
- Utan arbetsställenumret kan ett rensat lead inte hämtas på nytt; kunden får söka igen (ny lagring, ny 30-dagarsperiod).
- Backup och återställning: tiden i Neons historik måste vara känd och kortare än marginalen.
- Kopior hos kunden (export, mejl som skickats) ligger utanför Zoltras kontroll – villkoren behöver reglera det (jurist).

### 10.1 Genomfört (lokalt på stripe-preview, ej committat eller driftsatt)

- **Migrering 29** (`lib/db/scb-retention-schema.sql`, block i `docs/migrations/29-scb-retention.*.sql`): kolumnerna
  `lead_contacts.scb_stored_at`, `lead_contacts.scb_purged_at` och `email_generations.scb_data`, ett index och en
  trigger som gör att `scb_stored_at` och `scb_purged_at` inte kan ändras när de väl är satta. Inga befintliga rader
  ändras och inget raderas av migreringen. Äldre poster behandlas konservativt i koden (se nedan), utan backfill.
- **Rensning** (`lib/leads/scbRetention.ts`) efter **28 dagar** från första lagringen (marginal: dagligt jobb som på
  Hobby kan starta när som helst under timmen, upp till cirka 25 timmar mellan körningar, plus 6 timmars historik i
  Neon: 28 d + 25 h + 6 h ≈ 29 d 7 h < 30 d; ett helt dygn med misslyckad rensning ryms däremot inte – larm krävs), i båda dagliga cron-jobben med
  transaktionslås mot samtidiga körningar:
  - sparade SCB-leads: alla registeruppgifter och arbetsställenumret tas bort; status, anteckningar och
    uppföljningsdatum finns kvar och leadet visas som "Registeruppgifter borttagna";
  - mejlhistorik med SCB-mottagare raderas helt (texterna innehåller mottagarens namn). Äldre poster utan markering
    räknas som SCB om de har mottagaruppgifter;
  - spärrkontroller för arbetsställen som inte längre finns i ett sparat SCB-lead raderas;
  - sökhistoriken gallras nu efter 28 dagar (`SEARCH_RETENTION_DAYS`).
- **Äldre poster:** SCB-leads utan `scb_stored_at` räknas från `created_at` (när leadet först sparades). Leads som är
  äldre än 28 dagar när koden driftsätts rensas vid första körningen.
- **Export:** `export: false` för SCB. Kontoexporten innehåller SCB-leads med status, anteckningar och tidpunkter men
  utan registeruppgifter (`registry_data: ej exporterad`); sökhistorik från SCB ingår inte. Mejlhistoriken exporteras
  som tidigare (högst 28 dagar gammal med SCB-mottagare). **Fråga:** räcker det för SCB:s villkor och för rätten till
  dataportabilitet?

### 10.1b Kompletterat 2026-12-27

- **Export av mejlhistorik:** poster med mottagare från SCB (markerade, eller äldre poster med mottagaruppgifter)
  exporteras utan mottagarfält, och mottagarens namn, e-post och webbplats ersätts med "[mottagare]" i genererade och
  redigerade texter. Kundens egna uppgifter (företagsprofil, erbjudande, inställningar och texterna i övrigt) ingår.
  **Kvarstående risk:** mottagarens namn i en böjd eller omskriven form som inte är identisk med det sparade namnet
  kan finnas kvar i en text.
- **Uteblivna cron-körningar:** varje statusanrop (görs vid sidvisning) kontrollerar högst var tionde minut per
  serverinstans om SCB-uppgifter är mer än ett dygn försenade. Är de det körs rensningen direkt (samma lås som cron) och
  administratören aviseras. Utan trafik på webbplatsen upptäcks inget – då krävs larm i Vercel eller en extern
  pulstjänst.

### 10.2 Kvar och öppet

- **Backupgrenar och SCB-uppgifternas ålder:** en backupgren innehåller SCB-uppgifter som redan var upp till 28 dagar
  gamla när grenen skapades. Gränsen gäller uppgifternas **ursprungliga** lagringsålder, inte grenens ålder. En gren
  måste därför raderas senast när den äldsta SCB-uppgiften i den når 30 dagar – för en gren som skapas i dag i praktiken
  inom **ett dygn**. Rekommendation: radera backupgrenar som innehåller SCB-uppgifter inom 24 timmar efter en lyckad
  migrering och verifiering. Manuella åtgärder (inget raderat av Claude):
  1. Neon → Branches: notera skapelsedatum för de tre äldre backupgrenarna, `backup-before-migration-29` (Preview) och
     den kommande Production-backupen.
  2. Grenar äldre än 2 dagar som innehåller SCB-leads, sökhistorik eller mejlhistorik: radera eller begränsa till
     data utan SCB-uppgifter (beslut hos ägaren).
  3. `backup-before-migration-29`: radera när Preview har verifierats.

- **Neons tre äldre backup-grenar** kan innehålla SCB-uppgifter äldre än 30 dagar. De ska granskas och tas bort eller
  ersättas med nya grenar som högst är 28 dagar gamla när lagringstiden infaller (beslut hos ägaren).
- Neons återställningshistorik är 6 timmar (uppgift från ägaren); ryms i marginalen.
- **Text:** sökhistoriken anger fortfarande "Sparas i 30 dagar" i gränssnittet och integritetspolicyn; gallringen sker
  efter 28 dagar (inom "högst 30"). Integritetspolicyn bör beskriva rensningen av sparade leads och mejlhistorik
  (ny version, jurist).
- **Tolkning (SCB):** om en ny hämtning förnyar lagringstiden – i dag räknas konservativt från första lagringen.
- Kopior hos kunden (skickade mejl, tidigare exporter) ligger utanför Zoltra (jurist: villkoren).

### 10.3 Verifiering av rensningen i Neon (skrivskyddad, 2026-12-27)

**Leads från november:** de saknar `scb_stored_at` och räknas från `created_at`, alltså mer än 28 dagar. De rensas vid
första rensningen efter att koden (4caaf62 eller senare) är driftsatt: i Preview vid nästa manuella körning av
billing-sync eller vid första sidvisningen efter deployen av 5c5f8c6 (kontrollen av försenad rensning körs då).
**Äldre mejlhistorik** med mottagaruppgifter (utan markering) raderas efter samma gräns.

Kör i Neon SQL Editor (gren Preview). Frågorna läser bara.

```sql
-- 1. Sparade SCB-leads: rensade, försenade (ska vara 0) och äldsta kvarvarande
SELECT count(*) FILTER (WHERE scb_purged_at IS NOT NULL) AS rensade,
       count(*) FILTER (WHERE scb_purged_at IS NULL AND COALESCE(scb_stored_at, created_at) < now() - interval '28 days') AS forsenade,
       min(COALESCE(scb_stored_at, created_at)) FILTER (WHERE scb_purged_at IS NULL) AS aldsta_kvar
FROM lead_contacts WHERE source = 'scb';

-- 2. Rensade leads har inga registeruppgifter kvar (ska vara 0)
SELECT count(*) AS rensade_med_rester FROM lead_contacts
WHERE scb_purged_at IS NOT NULL AND (name <> '' OR email <> '' OR phone <> '' OR address <> '' OR website <> ''
  OR company <> '' OR place_id IS NOT NULL OR industry IS NOT NULL OR size_class IS NOT NULL OR contact_meta IS NOT NULL);

-- 3. Mejlhistorik med SCB-mottagare äldre än 28 dagar (ska vara 0)
SELECT count(*) AS forsenad_mejlhistorik FROM email_generations
WHERE created_at < now() - interval '28 days'
  AND (scb_data IS TRUE OR (scb_data IS NULL AND (COALESCE(form_data->>'prospectName','') <> '' OR COALESCE(form_data->>'prospectEmail','') <> ''
       OR COALESCE(form_data->>'prospectWebsite','') <> '' OR COALESCE(form_data->>'prospectIndustry','') <> '')));

-- 4. Sökhistorik äldre än 28 dagar och spärrkontroller utan sparat SCB-lead (båda ska vara 0)
SELECT (SELECT count(*) FROM lead_searches WHERE created_at < now() - interval '28 days') AS forsenad_sokhistorik,
       (SELECT count(*) FROM scb_workplace_checks c WHERE NOT EXISTS (SELECT 1 FROM lead_contacts l
          WHERE l.source = 'scb' AND l.scb_purged_at IS NULL AND l.place_id = 'scb:' || c.cfar_nr::text)) AS foraldralosa_kontroller;
```

**Säker verifiering utan att förstöra data:** kör frågorna före och efter en rensning. Rensningen tar bara bort det som
redan har passerat gränsen och behåller status, anteckningar och uppföljning. Vill du se effekten utan att röra riktiga
leads: skapa en egen Neon-gren från Preview, kör rensningen där (billing-sync mot en lokal app kopplad till grenen) och
jämför frågorna – radera sedan grenen samma dag (den innehåller SCB-uppgifter).

**Backupgrenar:** en gren innehåller uppgifterna i den ålder de hade när grenen skapades och åldras därefter. Grenar
som skapades före rensningen (t.ex. `backup-before-migration-29` och de tre äldre) innehåller därför **redan nu**
SCB-uppgifter äldre än 30 dagar (leads från november) – de bör raderas av ägaren snarast.
