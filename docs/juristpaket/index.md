# Juristpaket – Zoltra Leads (27 december 2026)

Underlag för juristens slutgranskning efter bedömningen att Zoltra inte får lanseras kommersiellt ännu. Inget i
paketet är ett juridiskt godkännande. Texterna visas på webbplatsen med en utkastmarkering tills juristen har godkänt dem.

## 1. Dokument att granska

| Dokument | Var texten finns | Version / ändrad |
|---|---|---|
| Användarvillkor | `/villkor`, `app/villkor/page.tsx` | 2026-12-27 |
| Integritetspolicy | `/integritet`, `app/integritet/page.tsx` | 2026-12-27 |
| Abonnemangsvillkor | `/abonnemangsvillkor`, `app/abonnemangsvillkor/page.tsx` | 2026-12-21 |
| Cookies | `/cookies`, `app/cookies/page.tsx` | 1 november 2026 |
| Kontakt och företagsuppgifter | `/kontakt`, `app/kontakt/page.tsx`, sidfoten `components/Footer.tsx` | 5 december 2026 |
| Köprutan | `components/CheckoutPanel.tsx` (text nedan) | – |
| Bakgrund och fakta | `docs/legal-review-2026.md` (avsnitt 8–10) | – |
| Invändningar från kontaktpersoner | `docs/gdpr-invandningar.md` | – |
| Förfrågan till SCB | `docs/scb-forfragan.md` | utkast, ej skickad (uppdaterad 2026-12-27) |
| Biträdesavtal med kunder | `docs/juristpaket/dpa-utkast.md` | utkast |
| Artikel 14-information | `docs/juristpaket/artikel-14.md` | utkast |
| Leverantörsbyte (Data Act) | `docs/juristpaket/data-act.md` | utkast |
| Leverantörer och överföringar | `docs/juristpaket/leverantorer.md` | inventering, ej verifierad |

**Saknas:** SCB:s faktiska API-villkor (godkänns i SCB:s registreringsportal och finns inte i repot), skriftligt besked
från SCB, och leverantörernas biträdesavtal (hämtas från respektive leverantör).

**Köprutans text (Pro, som den visas):** "Teckna Pro · Pris exkl. moms 899 kr/mån · Moms 25 % 224,75 kr/mån · Att
betala per månad 1 123,75 kr. Abonnemanget börjar gälla och 1 300 krediter blir tillgängliga när betalningen är
bekräftad. Det förnyas automatiskt varje månad tills du säger upp det, och du kan säga upp det när som helst under
Konto." Kryssrutor: (1) "Jag köper för ett svenskt företag (till exempel aktiebolag, handelsbolag eller enskild firma) i
dess verksamhet. Zoltra Leads säljs inte till privatpersoner eller utländska företag. Företagsnamn, faktureringsadress
och eventuellt momsregistreringsnummer anger du i Stripes betalningsformulär." (2) "Jag godkänner abonnemangsvillkoren."
(3) "Jag vill att abonnemanget och krediterna börjar gälla direkt när betalningen är genomförd." Knapp: "Gå till
betalning – 1 123,75 kr/mån inkl. moms". Under knappen: "Betalningen sker hos Stripe. Planen aktiveras när betalningen
är bekräftad."

## 2. Juristens sex krav – läge

| Krav | Läge | Vad som behövs |
|---|---|---|
| 1. Biträdesavtal med kunder | Utkast enligt juristens preliminära ansvarsfördelning. Inte aktiverat. | Godkännande; därefter hänvisning i villkoren och godkännande vid registrering och köp (kodändring) |
| 2. Artikel 14 och invändningar | Utkast med tre alternativ. Invändningar respekteras redan vid sökning, kontaktuppslag, sparande, export och i mejlhistoriken; utskick från Zoltra finns inte. | Beslut om hur informationen lämnas |
| 3. SCB-besked och e-postspärr | Vid e-postspärr (eller reklamspärr) i registret lämnas ingen e-postadress ut, ingen webbplats söks och **mejlförslag kan inte skapas**. Samma sak gäller när spärrstatusen är okänd (kontaktuppgifterna inte hämtade eller inte kontrollerade nyligen). Spärren kontrolleras även på servern innan AI-anropet, mot SCB:s egna spärrkoder (inte klientens uppgifter), så att den inte kan kringgås med ett direkt API-anrop (se avsnitt 2a). Zoltra skickar inga mejl. Skriftligt besked saknas. | SCB:s skriftliga svar och bekräftelse av spärrkodernas betydelse |
| 4. Data Act | Utkast till villkorstext med avgränsning. | Juristens tolkning av tillämplighet och undantag |
| 5. Leverantörers DPA och överföringar | Inventering – inget verifierat. | Hämta och arkivera avtal; juristens bedömning |
| 6. Företagsuppgifter | Namn, org.nr, momsreg.nr, e-post och adress utan gatunummer visas på `/kontakt`, i sidfoten och i villkoren. | Gatunummer (avsnitt 5) |

**Rekommendationerna:**
- *Enskilda firmor i sökresultaten:* utesluts redan. Arbetsställen vars organisationsnummer är ett personnummer
  (månadssiffrorna under 20) visas, sparas och kontrolleras inte (`isNaturalPerson`, `lib/leads/scb.ts`). Okänt format
  räknas som personnummer. *Enskilda firmor som kunder:* köprutan nämner enskild firma, och Zoltra kan inte kontrollera
  köparens företagsform före betalning. **Beslut:** ska köprutan och villkoren ändras till juridiska personer?
- *AI-märkning:* resultatrutan anger nu "Skrivna med AI. Läs igenom och anpassa innan du skickar – du ansvarar för det
  du skickar." Användarvillkoren säger att förslagen tas fram med AI. **Fråga:** räcker det med hänsyn till
  AI-förordningens transparenskrav för genererad text, eller behövs märkning i själva mejltexten?

## 2a. Serverkontrollen av e-postspärren och kvarvarande risk

**Så fungerar den** (`lib/leads/emailDraftGuard.ts`, före AI-anropet och innan krediter dras):
- Spärrstatusen läses bara från SCB:s eget svar (sparade spärrkoder per arbetsställe), aldrig från uppgifter som
  webbläsaren skickar. Bara en kontroll som är högst 14 dagar gammal och har kod 1 för både reklam och e-post tillåter
  ett förslag. Spärr, okänd kod, saknad eller för gammal kontroll och databasfel stoppar förslaget.
- Det valda företaget måste höra till kontot (en egen sökning, sökhistoriken eller ett sparat lead). Ett påhittat eller
  annat kontos företag räknas som okänt och stoppas.
- Servern kontrollerar alltid också kontots egna SCB-företag med samma namn, även om webbläsaren inte anger vilket
  företag det gäller. Jämförelsen bortser från skiftläge, blanksteg, skiljetecken, osynliga tecken, å/ä/ö-varianter och
  bolagsform (AB, HB, Aktiebolag med flera). Hellre en spärr för mycket än för lite.
- Manuella mejlförslag till företag som inte finns bland kontots SCB-uppgifter fungerar som tidigare.

**Kvarvarande risk:**
1. Den som skriver in ett väsentligt annat namn (till exempel ett annat stavfel eller ett förkortat namn), eller ett
   företag som kontot aldrig hämtat i Zoltra, kan skapa ett manuellt förslag. Zoltra lämnar då inte ut några uppgifter
   från SCB (spärrade adresser lämnas aldrig ut), och mottagarens adress måste användaren ha skaffat själv.
2. Flera arbetsställen med samma namn: är ett av dem spärrat eller okontrollerat stoppas förslag till alla.
3. En kontroll som är äldre än 14 dagar kräver att kontaktuppgifterna hämtas igen innan ett förslag kan skapas.

**Fråga till juristen:** räcker detta, eller ska användarvillkoren uttryckligen förbjuda marknadsföring till företag
som har spärrat e-post hos SCB, även när uppgifterna har skaffats på annat sätt?

## 3. Övriga obesvarade frågor

1. Rättslig grund och lagringstid för köpkontroll, granskningsärenden och auditlogg (`legal-review` 8.3).
2. Räcker exporten utan SCB-uppgifter för dataportabilitet, och får radering vänta tills ett uppsagt abonnemang har
   upphört?
3. Ångerrätt, återbetalning och tvist i abonnemangsvillkoren.
4. Godkännande av nya villkorsversioner för befintliga användare.
5. **Introduktionserbjudandet:** Production har 0 utnyttjade erbjudanden och 0 Stripe-abonnemang (skrivskyddad kontroll
   2026-12-27). Styckena om tidigare introduktionsabonnemang kan därför sannolikt strykas – juristens beslut.

## 4. Kod att känna till

- Sökning och kontaktuppslag: `app/api/find-leads/*`. Sparade leads: `app/api/leads/*`. Mejlhistorik: `lib/history.ts`.
  Export och radering: `lib/account.ts`.
- SCB-spärrar: `lib/leads/scb.ts`, `app/api/find-leads/contact/route.ts`, `lib/leads/scbChecks.ts`,
  `lib/leads/emailBlock.ts` (gränssnittet) och `lib/leads/emailDraftGuard.ts` (servern).
- Invändningar: `lib/leads/suppression.ts`. 28-dagarsrensning: `lib/leads/scbRetention.ts`, migrering 29.

## 5. Företagsuppgifter du måste ange

Visas i dag: Zoltra Handelsbolag · organisationsnummer 969804-6092 · momsregistreringsnummer SE969804609201 ·
"Siguldagatan, 521 40 Falköping, Sverige" · nils@zoltra.se.

Saknas eller ska bekräftas:
1. **Gatunummer** (och eventuell lägenhets- eller c/o-uppgift) för Siguldagatan.
2. Att nils@zoltra.se är den officiella kontaktadressen.
3. Telefonnummer, om juristen bedömer att det krävs.
4. Uppgift om registrering hos Bolagsverket, om juristen kräver det.
