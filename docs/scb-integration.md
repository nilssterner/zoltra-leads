# SCB:s allmänna företagsregister i Zoltra

**Status:** förberett 28 oktober 2026. Ingen riktig anslutning har gjorts. Google Places är fortfarande standard.

Källor: [SCB – API:et för SCB:s allmänna företagsregister](https://www.scb.se/vara-tjanster/bestall-data-och-statistik/foretagsregistret/avgiftsfria-uppgifter-i-foretagsregistret/) och OpenAPI-specifikationen `https://apiafr.scb.se/swagger/v1/swagger.json` (version 3.0.4, hämtad 28 oktober 2026, publik). Dokumentationen finns på https://apiafr.scb.se/scalar/.

## API (enligt specifikationen)

- Bas-URL `https://apiafr.scb.se/v1`. Nyckeln skickas i headern `X-API-Key`.
- REST/JSON. Fel returneras som `application/problem+json`.
- Paginering med `limit` (högst 5 000) och `cursorId`. Läs `pagination.nextCursorId` tills `pagination.hasMore` är `false`.
- Högst 5 anrop/s per nyckel. Vid överbelastning svarar API:et 429.
- Stängt 04:00–04:30 varje natt. Data uppdateras nattligen.
- **Filter tar en dimension per anrop:** näringsgren (primär, `rangordning=1`), kommun, län, anställdaklass, för juridiska enheter även omsättningsklass och juridisk form. Bransch och kommun kan inte kombineras i ett anrop.
- Det finns `/count` för varje filter, uppslag per `cfarNr` (arbetsställe) och `peOrgNr` (juridisk enhet), samt kodtabeller.

## Fält

| Fält | Finns | Var (fältnamn) |
|---|---|---|
| Företagsnamn | Ja | `juridiskaenheter`: `namn` (även `foretagsnamn`) |
| Organisationsnummer | Ja | `orgNr`, `peOrgNr` (för fysiska personer är det personnumret) |
| Arbetsställe | Ja | `arbetsstallen`: `cfarNr`, `ben` (benämning) |
| SNI | Ja | `primarNaringsgren` / `naringsgrenar` (`naringsgren`, `rangordning`, `andelProcent`) |
| Ort och kommun | Ja | `postAdress.postOrt`, `belagenhetsadress.kommun` / `lan` / `bPostOrt`, `kommunSate` |
| Adress | Ja | `postAdress` (`gatuAdress`, `coAdress`, `postNr`), `belagenhetsadress.bGatuAdress` |
| Storleksklass | Ja | `anstKl` (anställda), `omsKl` (omsättning) |
| Telefon | Ja, bara i "full"-anrop | `tel` |
| E-post | Ja, bara i "full"-anrop | `epost` |
| **Webbplats** | **Nej** | finns inte i specifikationen |
| Spärrar | Ja | `reklamSparrTyp`, `telefonSparrTyp`, `epostSparrTyp` (kodtabeller finns) |
| Koordinater | Ja, bara i "full"-anrop | `geografiskInformation` (SWEREF 99-koordinater, tätort/småort) |
| Status m.m. | Ja | `aeStat`, `ftgStat`, `jurform`, `momsStat`, `fSkattStat`, `arbGivStat`, `sektor` |

## Implementation

- `lib/leads/scb.ts`: adapter för transport, kodtabeller, sökning och normalisering. Endast server. Nyckeln läses från `SCB_API_KEY`.
- `lib/leads/scbSearch.ts`: leadsökning med samma kreditregler. 10 krediter dras för en genomförd sökning; okänd kommun eller bransch kostar inget; tekniska fel återför krediterna.
- `lib/leads/sources.ts`: ursprung, licensstatus och flaggor för lagring, export och AI per källa. Flaggorna kontrolleras vid sparande (`/api/leads`), export (`lib/account.ts`) och mejlgenerering (`leadContext`).
- `lib/mock/scb.ts`: testdata i API-format. Används i mockläge och i testerna.
- `lead_contacts.source`: ny kolumn som bara läggs till. Befintliga rader ändras inte.

**Sökning:**
1. Kommun och SNI-koder slås upp i kodtabellerna.
2. `/count` avgör vilken dimension som är minst. Den hämtas med paginering (högst 20 000 rader) och filtreras på den andra.
3. Dubbletter tas bort på `cfarNr`. Valt storleksfilter (`anstKl`: 0 anställda = kod 1, 1–9 = 2–3, 10–49 = 4–5, 50+ = 6–16; kod 0 = uppgift saknas, bara i "Alla storlekar") tillämpas på de hämtade raderna, utan extra anrop.
4. Sortering: närmaste kommun, sedan 1–49 anställda, 50+, 0 anställda och okänd storlek; inom gruppen giltig besöksadress först, sedan storleksklass och namn. De 20 första visas; telefon och e-post hämtas efteråt för dem.
5. Läses listan inte helt (20 000 rader eller tidsgränsen) märks resultatet som ett begränsat urval i meddelandet och i sökhistoriken.

**Försiktighetsregler:**
- Arbetsställen med reklamspärr utesluts.
- Telefon eller e-post med spärr döljs.
- Okända spärrkoder räknas som spärrade.
- Enskilda näringsidkare (personnummer) utesluts.
- Webbplats lämnas tom. AI-rankning används inte för SCB-resultat.
- **Inga SCB-uppgifter till AI (Anthropic):** `ai: false` för `scb`. I mejlgenereringen (`app/api/generate-email/route.ts`)
  gäller SCB-läget för allt utom uttryckligen `ZOLTRA_LEAD_SOURCE=google_places`, även okonfigurerad källa. Servern
  ignorerar då klientens `leadSource`, `leadContext` och tidigare ämnesrader (`previousSubjects`, även vid
  regenerering från historiken – de finns kvar i Zoltras historik), skickar inte mottagarens webbplats, e-post eller
  bransch och ersätter namnet med platshållaren `{{FÖRETAG}}`. Namnet sätts in efter AI-svaret med
  svensk genitiv (`AB:s`, `Lindqvists`). En platshållare som inte kan sättas in avvisas och krediten återförs.
  Branschen i prompten är användarens eget sökord. Kvar: fri text som användaren själv skriver (företagsprofil,
  erbjudande, motivering) skickas oförändrad och kan inte kontrolleras – fältet har en upplysning om att inte klistra
  in uppgifter från registret.

## Källhänvisning och reklamspärrar (SCB:s användarvillkor)

- **Källa och bearbetning:** "Källa: SCB:s allmänna företagsregister. Egen bearbetning av Zoltra." (`SCB_ATTRIBUTION` i
  `lib/leads/sources.ts`) visas under SCB-sökresultaten, under Pipeline och i det sparade leadet, och följer med i
  kontoexporten (`source_attribution` per sparat lead och per sökning från SCB).
- **Spärrkoder** (verifierade mot SCB:s kodtabeller 2026-11-29, låsta i `lib/leads/scb.ts`): bara kod 1 tillåter
  kontakt. Reklam 2 (Har frånsagt sig reklam) stänger alla kanaler; telefon 2 (telemarketing) och 3 (Nix-telefon)
  spärrar telefon; e-post 2 spärrar e-post. Null, saknade och okända värden räknas som spärrade. Kodtabellerna hämtas
  inte för tolkningen, så ett fel där kan inte öppna en spärr. Ändrar SCB koderna måste konstanten uppdateras.
- **Reklamspärrar:** sökresultat med reklamspärr visas inte, spärrade telefonnummer och e-postadresser lämnas inte ut.
  Sparade leads kontrolleras inte på nytt; en spärr som registreras senare syns därför inte. Pipeline, det sparade
  leadet och exporten (`scbNotice`) upplyser om att reklamspärrar kan ha tillkommit och måste respekteras.
- **Spärrstatus för sparade SCB-uppgifter (etapp 1):** tabellen `scb_workplace_checks` (migreringen
  `scb-workplace-check-schema.sql`) sparar SCB:s råkoder per arbetsställe. Den skrivs bara av servern efter SCB:s
  eget svar i kontaktuppslaget (`getWorkplaceContact`), aldrig från klienten. `lib/leads/scbChecks.ts` maskar efter
  GDPR-maskningen i sparade leads (GET, POST, statusbyte, detaljvy), kontoexporten och sökhistoriken (visning och
  export): telefon och e-post visas bara med status `verified`, högst 14 dagar gammal och kod 1. Reklamspärr döljer
  båda kanalerna. Saknad rad, för gammal kontroll, `not_found`, null eller okänd kod, ogiltigt `scb:<cfarNr>` eller
  att tabellen inte kan läsas döljer uppgifterna (svaret får `scb_check` med orsak). En sparad uppgift blir synlig
  igen bara efter ett verifierat SCB-svar (kontaktuppslaget eller omkontrollen nedan). Utkorg, mejlhistorik och utskick
  (avstängda i `lib/features.ts`) kan inte kopplas till ett `cfarNr` och omfattas inte.

- **Omkontroll (etapp 2):** `/api/cron/scb-recheck` (`lib/leads/scbRecheck.ts`) kräver `CRON_SECRET` och är
  spärrad i Production (`VERCEL_ENV=production` ger 404). Schemat `15 4 * * *` (UTC, efter SCB:s stängning
  04:00–04:30 svensk tid) står i `vercel.json`; Vercel kör cron bara mot Production, så i Preview körs den manuellt:
  `GET` med `Authorization: Bearer <CRON_SECRET>`. Unika `cfarNr` i sparade SCB-leads, saknad status först och
  därefter äldsta; omkontroll efter 7 dagar. Uppslaget `/arbetsstallen/{cfarNr}` (utan `/full`) går genom den
  gemensamma kön. Fel, tidsgräns och 429 ändrar inget (429 avbryter körningen); 404 och enskild näringsidkare ger
  `not_found`. Tidsbudget 240 s (funktionen 300 s), en körning i taget (låset `lock:scb-recheck` i
  `api_rate_limits`). Loggen och svaret innehåller bara antal: kontrollerade, misslyckade och arbetsställen utan
  kontroll eller med kontroll äldre än 10 dagar (felnivå om något misslyckas eller släpar efter).

## Licensstatus

`licenseStatus: 'muntligt_godkand'` i `lib/leads/sources.ts`. Ägaren uppger (2026-11-05) ett muntligt godkännande från SCB för:
kommersiell SaaS-användning, visning för betalande kunder, lagring i 30 dagar (sökhistorik), sparade leads, export och
B2B-prospektering. Godkännandet är **inte skriftligt och inte oberoende verifierat**, och användarvillkoren nedan är fortfarande
inte citerade. Begär gärna en skriftlig bekräftelse (scbforetag@scb.se) och spara den med datum.

Muntligt godkännande räknas inte som `bekräftad`. Sökhistoriken slås därför på separat med `ZOLTRA_SEARCH_HISTORY_UNVERIFIED=1`.
Reklamspärr, spärrade kontaktuppgifter och uteslutning av enskilda näringsidkare gäller oavsett licensstatus.

## Måste verifieras manuellt

1. **Användarvillkoren** godkänns i [Registreringsportalen](https://registreraafr.scb.se/) och har inte lästs. Kontrollera:
   - om data får visas för, sparas hos och exporteras av Zoltras användare (kommersiell SaaS)
   - om data får skickas till extern AI (Anthropic)
   - om källa måste anges
   - om nyckeln som "inte får delas" får användas av en server som betjänar många användare
2. **Licensen** för API-data. SCB:s öppna data anges allmänt som CC0, men det är inte bekräftat för detta API.
3. **Spärrkodernas betydelse** (`reklamsparrtypkoder`, `telefonsparrtypkoder`, `epostsparrtypkoder`) och om reklamspärr innebär förbud mot att visa uppgifterna i en prospekteringstjänst.
4. **Kodformat:** formatet på `naringsgrenKod` i filtret (t.ex. 5 siffror i SNI 2025) och om `belagenhetsadress.kommun` innehåller kod eller namn.
5. **Arbetsställestatus** (`aeStat`): vilka koder betyder verksamt? Inaktiva arbetsställen filtreras inte i dag.
6. **Personuppgifter:** [SCB:s dokument om API-användares personuppgifter](https://www.scb.se/contentassets/8a8eb5c3d45f461ea93482f8e8d4de4f/behandling-av-api-anvandares-personuppgifter.pdf) och hur enskilda firmor ska hanteras om de ska visas.

## Ansluta en egen nyckel och göra ett begränsat test

1. Registrera dig i https://registreraafr.scb.se/, läs och godkänn användarvillkoren och ansök om en API-nyckel.
2. Lägg till i `.env.development.local` (gitignorerad, endast server; använd aldrig `NEXT_PUBLIC_`):
   ```
   ZOLTRA_LEAD_SOURCE=scb
   ZOLTRA_MOCK_EXTERNAL=
   ZOLTRA_LIVE_TEST=1
   SCB_API_KEY=<din nyckel>
   ```
   `ZOLTRA_LIVE_TEST=1` aktiverar riktiga anrop även mot Anthropic om `ANTHROPIC_API_KEY` är satt. Lämna den tom om bara SCB ska testas; mejlgenereringen svarar då med ett fel och återför krediten.
3. Starta om `npm run dev`. Undvik 04:00–04:30.
4. Logga in med testkontot och sök med en bransch och en liten kommun, t.ex. "bageri" i Falköping. En sökning gör ungefär 10–30 anrop (kodtabeller, count, en till fyra listsidor och upp till 20 detaljuppslag) och tar några sekunder.
5. Kontrollera:
   - att namn, adress, telefon och e-post stämmer med SCB
   - att spärrade uppgifter inte visas
   - att inga enskilda firmor finns med
   - att 10 krediter dras
6. Återställ efteråt: `ZOLTRA_LIVE_TEST=`, `ZOLTRA_MOCK_EXTERNAL=1` och töm nyckeln. Behåll `ZOLTRA_LEAD_SOURCE=scb` (eller `google_places`): utan giltigt värde ger leadsökningen ett konfigurationsfel.

**Utan nyckel**, med `ZOLTRA_LEAD_SOURCE=scb` och mockläge, visar `npm run dev` SCB-testdata för Göteborg.
