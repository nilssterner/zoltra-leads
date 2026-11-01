# Zoltra – granskningsunderlag för juridiska dokument

**Status:** utkast. De publika sidorna `/integritet`, `/villkor`, `/abonnemangsvillkor`, `/cookies` och `/kontakt` är skrivna utifrån koden per 28 oktober 2026 och ska granskas av jurist innan lansering. Sidorna visar en utkastmarkering tills `LEGAL_DRAFT` i `components/LegalLayout.tsx` sätts till `false`. Rättskällorna nedan har inte kontrollerats mot aktuell lydelse – verifiera dem.

## 1. Uppgifter som måste kompletteras

| # | Uppgift | Var den behövs |
|---|---|---|
| 1 | [KRÄVER BESLUT] Postadress (geografisk adress) för Zoltra Handelsbolag | Kontakt, integritetspolicy, villkor (e-handelslagen 8 §) |
| 2 | [KRÄVER BESLUT] Är bolaget momsregistrerat? Momsregistreringsnummer | Priserna är sedan 28 oktober 2026 definierade som 899 / 1 499 kr **inklusive** 25 % moms (719,20 / 1 199,20 kr exklusive moms). Prisuppgifterna i abonnemangsvillkoren är rättade. Momsen specificeras inte på Stripes kvitton förrän registreringen finns i Stripe Tax (`docs/stripe.md`). Om bolaget inte är momsregistrerat ska prisvisningen ändras (`lib/pricing.ts`) |
| 3 | [KRÄVER BESLUT] Telefonnummer eller annan snabb kontaktväg | Distansavtalslagen kräver kontaktuppgifter till näringsidkaren |
| 4 | [KRÄVER BESLUT] Namn på leverantörer av drift, databas och e-post (t.ex. Vercel, databasleverantör, Resend) och deras lagringsland | Integritetspolicyn anger bara kategorier tills detta är bekräftat |
| 5 | [KRÄVER BESLUT] Lagringstid för `free_credit_claims` (hash av e-post), serverloggar/felloggar och sparade leads. Bekräfta även de tider som koden tillämpar i dag: spärrar mot för många anrop 1 dygn, dagsräknare 7 dagar | Integritetspolicyn anger "så länge du har ett konto", "även efter radering" och att felloggarnas tid styrs av driftleverantören |
| 6 | [KRÄVER BESLUT] Lägsta ålder för konto (t.ex. 18 år) | Användarvillkor |
| 7 | [KRÄVER BESLUT] Följer bolaget ARN:s beslut? | Användarvillkor (ARN nämns, men inget åtagande) |
| 8 | [KRÄVER BESLUT] Betalningsleverantör, betalsätt, debiteringsdag, kvitton och fakturor | Abonnemangsvillkor när betalning finns |
| 9 | [KRÄVER BESLUT] Återbetalning vid uppsägning, vid ånger och vid fel (pro rata?) | Abonnemangsvillkor |
| 10 | [KRÄVER BESLUT] Hur lång varsel vid prisändring och villkorsändring (”i god tid” är inte preciserat) | Användar- och abonnemangsvillkor |
| 11 | [KRÄVER BESLUT] Rutin och svarstid för förfrågningar om tillgång, rättelse, radering, dataportabilitet och invändning | Integritetspolicyn hänvisar till e-post |

## 2. Juridiska frågor

| # | Fråga | Kommentar |
|---|---|---|
| A | Personuppgiftsansvar för leads. Är Zoltra självständigt personuppgiftsansvarig för insamlingen (Google Places, e-post från webbplatser) och användaren ansvarig för kontakten? Eller är Zoltra biträde åt företagsanvändare, eller gemensamt ansvariga (art. 26)? | Avgör om ett personuppgiftsbiträdesavtal ska erbjudas företagskunder och hur art. 14 uppfylls |
| B | Personuppgiftsbiträdesavtal (art. 28) med Anthropic, Google, drift-, databas- och e-postleverantör | Kontrollera att avtal finns och var data behandlas |
| C | Rättslig grund för uppgifter om kontaktpersoner (berättigat intresse, art. 6.1 f) – intresseavvägning måste dokumenteras | Policyn anger berättigat intresse som utkast |
| D | Art. 14: Räcker informationen på `/integritet` för kontaktpersoner, eller krävs information direkt till dem (art. 14.3, undantag 14.5 b)? | Särskilt när e-post hämtas från webbplatser |
| E | Hash av e-post i `free_credit_claims` (HMAC med hemlig nyckel sedan 28 oktober 2026, utan användar-id efter radering) – är det fortfarande personuppgift (pseudonymiserad) och är lagringen utan tidsgräns proportionerlig? | Äldre osaltade rader finns bara för konton som raderats före ändringen och uppgraderas om adressen registreras igen |
| F | Tredjelandsöverföring till USA: är Anthropic och Google anslutna till EU–US Data Privacy Framework för de aktuella tjänsterna, eller används standardavtalsklausuler? | Policyn beskriver mekanismerna allmänt |
| G | Ångerrätt för digitala tjänster med krediter: när upphör ångerrätten, och hur beräknas ersättning för förbrukade krediter? Krävs ett uttryckligt samtycke till att tjänsten börjar under ångerfristen? | Lag (2005:59) 2 kap. 11, 12 och 15 §§ |
| H | Krav på ångerfunktion (”ångerknapp”) enligt direktiv (EU) 2023/2673 och hur det har genomförts i svensk rätt | Gäller avtal som ingås online – måste finnas när betalning lanseras |
| I | Lag (2022:260) om digitala tjänster: påföljder vid fel, och om villkorens ansvarsbegränsning är förenlig med den | |
| J | Prisinformationslagen: räcker det att visa både pris exklusive och inklusive moms, eller ska priset inklusive moms framhävas för konsumenter? | |
| K | Kan konsumenter godkänna villkoren genom en informationstext vid registrering (ingen kryssruta), eller krävs en aktiv handling? | Ingen förkryssad ruta finns |
| L | Googles villkor för Google Maps Platform: får Places-innehåll sparas i sparade leads och historik (utöver `place_id`), skickas till en AI-leverantör och visas utan Googles logotyp/attribuering? Måste slutanvändare godkänna Googles tilläggsvillkor (finns i användarvillkoren)? | Kontrollera aktuella Google Maps Platform Terms och Service Specific Terms |
| M | Hämtning av e-post från företagens webbplatser: förhållande till webbplatsernas villkor, robots.txt och dataskyddsreglerna | |
| N | Marknadsföringslagen 19–20 §§ (e-post till fysiska personer och enskilda firmor) – är informationen till användarna tillräcklig? | Användarvillkoren beskriver ansvaret allmänt |
| O | Cookies: bekräfta att endast nödvändiga cookies används och att samtycke därför inte krävs | Lag (2022:482) om elektronisk kommunikation 9 kap. 28 § |
| P | Ansvarsbegränsningen gentemot företag och undantaget för konsumenter | Avtalsvillkorslagen |

## 3. Funktioner som dokumenten förutsätter men som saknas i koden

- Betalning, ångerfunktion, uppsägning och kvitton (abonnemangsvillkoren anger att betalplanerna inte går att teckna).
- Avregistrering/spärrlista för kontaktpersoner som invänder.
- Meddelanden om villkors- och prisändringar.

## 4. Rättskällor att verifiera

- Dataskyddsförordningen (EU) 2016/679, art. 6, 12–14, 15–22, 26, 28, 44–49
- Lag (2005:59) om distansavtal och avtal utanför affärslokaler
- Lag (2022:260) om avtalsrättsliga regler om tillhandahållande av digitalt innehåll och digitala tjänster
- Direktiv (EU) 2023/2673 (ångerfunktion) och svenskt genomförande
- Prisinformationslag (2004:347)
- Lag (1994:1512) om avtalsvillkor i konsumentförhållanden
- Marknadsföringslag (2008:486) 19–20 §§
- Lag (2002:562) om elektronisk handel och andra informationssamhällets tjänster, 8 §
- Lag (2022:482) om elektronisk kommunikation 9 kap. 28 §
- Mervärdesskattelag (2023:200)
- Google Maps Platform Terms of Service och Service Specific Terms (Places API)

## 5. Konto, export och radering (implementerat 28 oktober 2026)

- **Export:** `POST /api/account/export` kräver inloggning och lösenord. JSON med konto, profil, inställningar, abonnemang, förbrukning, historik, sparade leads, sessioner (tid, IP, webbläsare), godkända villkor, kopplade mejlkonton (utan tokens), utskick och sekvenser. Lösenordshash, sessionstoken, verifieringstoken och OAuth-tokens ingår inte.
- **Radering:** `POST /api/account/delete` kräver inloggning, lösenord och bekräftelsen "RADERA". Allt kopplat till kontot raderas i en transaktion.
- **Undantag som sparas efter radering:**
  - `free_credit_claims` (HMAC av normaliserad e-post; användar-id ersätts med `raderat-konto` vid radering) – [KRÄVER BESLUT] lagringstid.
  - `rate_limits` (Better Auth) och `api_rate_limits` (IP-adress eller konto-id) – rensas när de är äldre än 1 dygn. `daily_caps` (konto-id) rensas efter 7 dagar.
  - Serverloggar hos driftleverantören – [KRÄVER BESLUT] lagringstid.
- **Lagstadgad lagring:** inga betalningar finns ännu, så inga räkenskapsuppgifter lagras. När Stripe införs måste räkenskapsinformation (fakturor, kvitton) sparas enligt bokföringslagen även om kontot raderas – [KRÄVER BESLUT] var och hur, och hur radering av konto med aktivt abonnemang hanteras (uppsägning först).
- **Godkända villkor:** tabellen `terms_acceptances` sparar version av användarvillkor och integritetspolicy vid registrering. Raderas med kontot – [KRÄVER BESLUT] om bevis om godkännande behöver sparas längre.

## 6. Versionshantering och avisering

- Versioner finns i `lib/legal.ts` (`LEGAL_VERSIONS`). Höj versionen vid väsentlig ändring.
- Användare som godkänt en äldre version kan tas fram med `SELECT user_id FROM terms_acceptances WHERE document = 'villkor' AND version <> '<ny version>'`.
- Avisering via e-post fungerar inte förrän en mejltjänst (Resend eller annan) är konfigurerad. Villkoren lovar därför inte e-post.
- [KRÄVER BESLUT] Hur aviseringen ska ske (e-post, meddelande i tjänsten), hur lång tid före ändringen och om ny aktiv acceptans krävs.

## 7. Google Places och leaddata – nuläge

| Uppgift | Hämtas | Visas | Sparas | Skickas till AI (Anthropic) |
|---|---|---|---|---|
| place id | Ja | Nej | Ja, vid "Spara lead" (`lead_contacts.place_id`) | Ja, i rankningen (som id) |
| Namn | Ja | Ja | Ja, sparat lead; i historikens formulär (`prospectName`) | Ja, rankning och mejlförslag |
| Adress | Ja | Ja | Ja, sparat lead | Ja, rankning och mejlförslag |
| Telefon | Ja | Ja | Ja, sparat lead | Ja, i leadkontext för mejlförslag |
| Webbplats | Ja | Ja | Ja, sparat lead; historikens formulär | Ja, mejlförslag |
| Betyg, antal omdömen | Ja | Betyg | Nej | Ja |
| Position | Ja | Avstånd | Nej | Avstånd |
| Länk till Google Maps | Ja | Ja | Nej | Nej |
| E-post från webbplatsen | Hämtas från webbplatsen, inte från Google | Ja | Ja, sparat lead | Ja, i leadkontext |

- Ingen cache av sökresultat. Ingen lagringstid för sparade leads utöver kontots livslängd – [KRÄVER BESLUT].
- Attribuering: leadkortet visar länken "Google Maps" men ingen logotyp eller text "Google" – kontrollera mot Googles attribueringskrav.
- Invändning från kontaktperson: hanteras manuellt via kontakt@zoltra.se. Det finns ingen spärrlista som hindrar att en företagsadress visas igen – [KRÄVER BESLUT] om spärrlista ska byggas och hur (t.ex. hash av e-post eller place id).
- Juridisk kontroll: frågorna L, M och N i avsnitt 2 gäller fortfarande.
- **Möjliga konflikter med Google Maps Platform-villkoren. Ingen av dem är kontrollerad mot aktuell lydelse; verifiera manuellt före riktiga sökningar:**
  1. Lagring: `place_id` får troligen sparas utan tidsgräns, men namn, adress, telefon och webbplats sparas i `lead_contacts` och i historiken. Det kan strida mot förbudet mot att cacha Places-innehåll.
  2. Export: sparade leads ingår i JSON-exporten. Det kan räknas som att Places-innehåll förs ut ur tjänsten.
  3. AI: namn, adress, betyg och omdömesantal skickas till Anthropic för rankning och mejlförslag. Kontrollera om villkoren begränsar användning av Google Maps-innehåll tillsammans med AI-tjänster från andra än Google.
  4. Attribuering: leadkorten visar länken "Google Maps", men varken Googles logotyp eller attribueringstext. Fältet för tredjepartsattribueringar hämtas inte.
  5. Särskilda villkor för kunder i EES kan gälla. Kontrollera vilka villkor som gäller för ett svenskt bolag.

## 8. Återstår tekniskt före lansering

- Stripe i testläge är förberett (Checkout, verifierade webhooks, kundportal, status, uppsägning, misslyckade betalningar). Inställningar, ångerfunktion och beslut om moms, ångerrätt och återbetalning återstår – se `docs/stripe.md`. Abonnemangsvillkor och integritetspolicy [BEHÖVER UPPDATERAS] innan betalplanerna öppnas.
- Kryptering av OAuth-tokens innan Gmail/Outlook aktiveras. Funktionen är avstängd i koden (`lib/features.ts`) och tokens används inte.
- Kostnadstak för API:er (Anthropic, Google) på kontonivå hos leverantörerna (komplement till Zoltras egna dagstak).

## 9. Säkerhetsåtgärder och dokumentändringar 28 oktober 2026

**Ändrat i dokumenten** (versioner av villkor och integritetspolicy höjda till 2026-10-28 i `lib/legal.ts`):

- Integritetspolicyn beskriver nu skydd mot missbruk (IP-adress, konto-id, dagsräknare, tillfälligt lås), felloggar, HMAC-hashen och att hashen frikopplas från kontot vid radering, samt de rensningstider som koden tillämpar.
- Cookiepolicyn listar bara inloggningscookien med dess egenskaper. OAuth-cookierna är borttagna eftersom Gmail/Outlook är avstängt. Den gamla cookien `zoltra_quota` och gammal lokal lagring tas bort automatiskt.
- Användarvillkoren nämner tekniska gränser utan att ange exakta tal.
- Registreringen länkar nu även till cookiesidan.

**Cookies och samtycke:** koden sätter bara `zoltra.session_token` (Better Auth, HttpOnly, SameSite=Lax, Secure i produktion). Det finns ingen analys, inga cookies från tredje part, ingen `session_data`- eller `dont_remember`-cookie och ingen lokal lagring. Ingen cookiebanner har lagts till. [KRÄVER BESLUT] Juristen bekräftar att cookien är strikt nödvändig (fråga O).

**Användare som godkänt äldre versioner:** [KRÄVER BESLUT] om användare som registrerat sig mot version 2026-10-25 ska informeras eller godkänna på nytt. Inga riktiga användare finns ännu om tjänsten inte har lanserats.

**Äldre anonyma rader:** `npm run db:orphans` (torrkörning) räknar rader vars `user_id` saknas i `users`. Med `--execute` raderas de och de främmande nycklarna valideras. Skriptet når bara den lokala databasen. Kör i produktion först efter säkerhetskopia och torrkörning. Lokalt fanns 0 sådana rader.

## 10. Tekniska beslut som återstår

- **Next.js:** uppgraderat 14.2.5 → 14.2.35 (senaste 14.x). `npm audit` visar fortfarande sårbarheter som bara är rättade i Next 15.5 eller senare (bland annat bildoptimering, Server Actions och rewrites). Zoltra använder ingen av dessa, och bildoptimeringen är avstängd i `next.config.js`. [KRÄVER BESLUT] När uppgraderingen till Next 15 eller 16 (major) ska göras och testas. Next 14 får inga fler säkerhetsrättningar.
- **Nyckel för e-posthash:** `ZOLTRA_EMAIL_HASH_KEY` (minst 32 slumpade tecken) bör sättas i produktion. Utan den används `BETTER_AUTH_SECRET`. Byts nyckeln kan tidigare konton få gratiskrediter igen.
- **OAuth-tokens (Gmail/Outlook):** funktionen är avstängd och tokens används inte. Föreslagen plan, som inte är utförd:
  1. Räkna raderna i produktion: `SELECT provider, COUNT(*) FROM connected_accounts GROUP BY 1`.
  2. Om raderna finns: återkalla dem hos Google/Microsoft eller be användarna koppla bort, och radera dem sedan med `DELETE FROM connected_accounts` efter säkerhetskopia. Alternativt kan bara tokens nollställas (`UPDATE connected_accounts SET access_token = '', refresh_token = NULL`).
  3. Innan funktionen aktiveras: kryptera tokens (t.ex. AES-256-GCM med nyckel i miljön).

  [KRÄVER BESLUT] Godkännande innan något raderas.
- **Better Auths `rate_limits`:** används fortfarande av Better Auth för registrering, inloggning och lösenordsåterställning och ska inte tas bort. Gamla rader (`"lastRequest"` äldre än 1 dygn) rensas nu tillsammans med Zoltras egna säkerhetstabeller.
