# Invändningar mot direktmarknadsföring (GDPR artikel 21.2–3) – spärrade kontaktuppgifter

> **Production får INTE aktiveras ännu.** Etapp 2 (externt ankare och spärr vid återställning) är implementerad,
> med privat Vercel Blob via OIDC som ankare, men den är inte prövad mot det riktiga Blob-lagret. Production aktiveras
> först när Preview har initierats och en övning med återställning av databasen har godkänts. Utan Blob-lager
> (`BLOB_STORE_ID`) lämnas inga kontaktuppgifter ut på Vercel (fail closed).

## Vad spärren gör

En registrerad person kan få en e-postadress eller ett telefonnummer spärrat. Zoltra lämnar då inte ut uppgiften,
oavsett om den kommer från SCB eller från företagets webbplats. Företaget visas som vanligt, liksom andra
kontaktuppgifter till samma företag.

| Var | Ansvar | Vad som händer |
|---|---|---|
| Kontaktuppslaget (SCB, webbplats, `registeredValue`) | Zoltra ansvarig | Uppgiften visas inte, sparas inte och används inte för att hitta webbplatsen. Finns en annan adress på webbplatsen kan den användas |
| Sökhistoriken, även kopior från före spärren | Zoltra ansvarig | Döljs när sökningen öppnas och exporteras. Administratörens skript rensar dessutom de lagrade kopiorna |
| Sparade leads, mejlhistorik (`prospectEmail`), utkorg | Kundens uppgifter, Zoltra troligen biträde | Döljs i alla svar och exporter. Kan inte sparas på nytt. **Raderas inte** i databasen (kräver beslut om ansvarsfördelning och biträdesavtal). Anteckningar ändras aldrig |
| AI-mejlgenerering | – | Kontaktuppgifter skickas aldrig till AI-tjänsten (sedan commit 9286c62) |

Leadkortet och pipelinen visar en diskret text: "E-postadressen visas inte efter en invändning" respektive
"Telefonnumret visas inte efter en invändning". Själva värdet visas aldrig.

## Teknik

- **Spärrlistan:** tabellen `contact_suppressions` (migrering `lib/db/contact-suppression-schema.sql`). Den innehåller bara HMAC-SHA256 av det normaliserade värdet (`e1:` eller `p1:` + 64 hex), typ, ärendereferens, verifieringssätt och datum. Ingen klartext.
- **Nyckel:** `ZOLTRA_SUPPRESSION_KEY`, minst 32 slumpade tecken. Den har ingen reserv i andra hemligheter.
  - Samma nyckel måste användas av allt som läser samma databas.
  - Försvinner eller byts nyckeln slutar alla spärrar att fungera. Spara den därför säkert, till exempel i en lösenordshanterare.
- **Normalisering:**
  - E-post: utan `mailto:`, trimmad och med gemener. +taggar behålls.
  - Telefon: svenska nummer i nationellt format. `+46 515 12 34 56`, `0046 515 12 34 56`, `+46 (0)515-12 34 56` och `0515-12 34 56` blir alla `0515123456`. Utländska nummer får formen `+landskod…`.
- **Fail closed:** saknas nyckeln eller kan listan inte läsas gäller följande:
  - kontaktuppslaget svarar 503 utan att anropa SCB;
  - sökhistoriken och sparade leads visas utan kontaktuppgifter (`contactsHidden: true`);
  - nya leads med kontaktuppgifter sparas inte (503);
  - exporten avbryts (503).
- **Loggar:** varken värden, hashar eller nyckeln loggas.
- **Kod:** `lib/leads/suppression.ts` (kontroll och maskering) och `lib/maintenance/suppression.ts` (registrering).

## Etapp 2: externt ankare och spärr vid återställning

- **Ankaret** (`lib/leads/suppressionAnchor.ts`) ligger utanför databasen och följer inte med vid en återställning.
  Det innehåller databasens identitet (`suppression_state.db_id`), databasens Neon-identitet (projekt, gren och databas, rapporterade av servern – inte endpointen, som byts med compute), nyckelns fingeravtryck, en
  kontrollsumma över de aktiva spärrarna och alla spärrar (återkallade markeras med `withdrawn`). Inga klartextvärden.
- **Kontrollen** görs vid varje uppslag med kontaktuppgifter, utan cache: ankaret läses och databasens identitet,
  kontrollsumma och träffar hämtas i en och samma fråga. Vid minsta avvikelse lämnas inga kontaktuppgifter ut, och
  loggen visar bara en orsakskod (`anchor_missing`, `digest_mismatch`, `key_mismatch`, `db_mismatch`, …).
- **Ändringar** (`add`, `withdraw`, `adopt`) görs med ett lås i databasen och skriver ankaret med `ifMatch` före COMMIT.
  Misslyckas skrivningen ändras inget; misslyckas COMMIT efteråt stängs utlämningen tills `reconcile` har körts.
- **`reconcile`** lägger bara tillbaka spärrar från ankaret. Den raderar aldrig okända rader (de rapporteras med
  ärendereferens för `adopt` eller `withdraw`), och återkallade spärrar tas bort bara med `--apply-withdrawals`.
- **`init`** skapar ankaret bara om det saknas och skriver aldrig över det. Finns spärrar eller en identitet i
  databasen krävs `--adopt-existing` efter manuell kontroll.

**Efter en återställning av databasen:** kör `verify` (visar antal och orsakskoder), sedan `reconcile` som torrkörning
och därefter med `--execute`. Kontaktuppgifter visas igen automatiskt när ankaret och databasen stämmer.

## Rutin för en invändning

1. **Ta emot** begäran på kontakt@zoltra.se, gärna med ämnet "Personuppgifter".
   - Skapa en rad i ärenderegistret med en ärendereferens `INV-ÅÅÅÅ-NNN`, till exempel INV-2026-001.
   - Registrera mottagningsdatum, kanal och typ (invändning mot direktmarknadsföring enligt artikel 21.2).
2. **Verifiera** att personen kontrollerar uppgiften. Spärra aldrig på obekräftad begäran: annars kan vem som helst dölja ett företags kontaktuppgifter.

   | Uppgift | Verifiering | `verified_by` |
   |---|---|---|
   | E-postadress | Skicka ett mejl till adressen och kräv ett svar från den | `email_reply` |
   | Telefonnummer | Skicka en kod med sms och få den tillbaka | `sms_code` |
   | Telefonnummer, om sms inte går | Ring upp numret | `phone_callback` |
   | Företagets allmänna adress eller växelnummer (info@, växel) | Bara på begäran av en verifierad företrädare för företaget, som en frivillig åtgärd. Hänvisa i första hand till reklamspärr hos SCB | `company_representative` |

3. **Registrera spärren.** Lokalt med ankaret i en lokal fil, eller mot Preview med `--target preview --blob-store <id>`
   (anslutningssträng, spärrnyckel och OIDC-token skrivs in dolt; bara identiteten `neon:noisy-bar-83666831/br-broad-lake-b9847l48/neondb` godtas, och Production-endpointen avvisas före anslutningen):
   - Kommando: `ZOLTRA_SUPPRESSION_KEY=… ZOLTRA_SUPPRESSION_ANCHOR_FILE=… npm run db:suppress -- add --kind email --ref INV-2026-001 --verified-by email_reply`.
   - Värdet skrivs in vid frågan och tas aldrig emot som argument.
   - Kör först utan `--execute` (torrkörning). Kör sedan med `--execute`.
   - Skriptet skriver bara ut ärendereferens och antal rader:
     - hur många sökningar i sökhistoriken som rensades;
     - hur många kopior kunderna har i sparade leads, mejlhistorik, utkorg och uppföljningar, och hur många konton det gäller.
   - Körning mot Preview eller Production kräver ett separat beslut. Skriptet når dem inte i dag.
4. **Dokumentera** i ärenderegistret:
   - verifieringssätt och datum;
   - antalet rensade sökningar;
   - antalet berörda kundkopior och konton.

   Själva värdet skrivs inte in i registret. Mejlväxlingen sparas i en egen mapp.
5. **Underrätta kunderna (artikel 19).**
   - Kunder med kopior ser automatiskt texten om invändningen i leadkortet och pipelinen.
   - Om kunderna också ska underrättas med mejl är ett juridiskt beslut som återstår. Om det beslutas: anteckna datum och sätt i ärendet.
   - Mottagare som inte går att identifiera (kunder som fått uppgiften för mer än 30 dagar sedan utan att spara den) dokumenteras som oproportionerlig ansträngning.
6. **Svara personen** inom en månad från mottagandet:
   - att uppgiften är spärrad i Zoltra;
   - på begäran, vilka kategorier av mottagare som har fått uppgiften (artikel 19, andra meningen).
7. **Avsluta** ärendet med datum.

**Radering enligt artikel 17.1 c:** Zoltras egna kopior, alltså sökhistoriken, rensas av skriptet. Hashen i spärrlistan sparas, eftersom den behövs för att invändningen ska fortsätta respekteras.

**Återkallad invändning:** etapp 1 har ingen funktion för det. En spärr tas bort manuellt efter beslut, och det registreras i ärendet.

## Före Production (etapp 2 och beslut)

- [ ] Godkänd övning med återställning i Preview, och ett beslut om skriptet för Production (egen Neon-identitet och eget Blob-lager) (se rutan överst).
- [ ] Juridiskt beslut: ska kundernas fält i sparade leads och mejlhistorik raderas eller bara maskeras? Behövs ett biträdesavtal i villkoren?
- [ ] Juridiskt beslut: ska kunderna underrättas med mejl utöver informationen i appen?
- [ ] Beslut om vem som får köra registreringen mot Production, och hur körningen loggas.
- [ ] Integritetspolicyn: invändningar respekteras utan intresseavvägning, spärrlistan sparas som hash, och rutinen beskrivs.
- [ ] Spärrkontroll i utskick och uppföljningar innan Gmail/Outlook aktiveras (`/api/send`, `/api/sequences/[id]/enroll`, cron-jobbet för uppföljningar).

## Administration via skyddad route (etapp 2)

`POST /api/admin/suppressions` kör `add`, `withdraw`, `verify` och `reconcile` mot miljöns egen databas, Blob-lager och nyckel.

- Avstängd (404) utan `ZOLTRA_SUPPRESSION_ADMIN=1`. Bara användar-id i `ZOLTRA_ADMIN_USER_IDS` (per miljö), och lösenordet anges vid varje anrop.
- Origin måste vara Zoltras egen och innehållet JSON (utöver `middleware.ts`). Max 20 anrop per 15 minuter.
- `execute` saknas = torrkörning. `add`, `withdraw` och `reconcile` med `execute` kräver `requestRef`. `withdraw` och `reconcile` med `execute` kräver `confirm: "<action>:<requestRef>"`.
- Auditlogg i två lager: miljöns privata Blob-lager (`suppression-audit/`, append-only med `allowOverwrite:false`, en start- och en resultatpost per åtgärd – överlever en återställning av databasen) och `suppression_audit` (migrering `suppression-audit-schema.sql`). Administratör, åtgärd, ärendereferens, miljö, tidpunkt och resultat; aldrig värdet, hashen eller nyckeln. Båda skrivs före åtgärden; kan någon inte skrivas utförs inget. Kan resultatet inte loggas efteråt visar svaret `auditComplete: false`.
- Svaret innehåller bara antal, orsakskoder, miljö och nyckelns fingeravtryck (8 tecken).

## Övningsspärr (test_drill)

För övningar i Preview finns `verifiedBy: "test_drill"`. Den registreras uttryckligen som test i spärrlistan
(`verified_by = 'test_drill'`), ankaret och auditloggen (`test_drill = true`, Blob: `testDrill: true`) – aldrig som en
verifierad begäran. Den godtas bara när alla villkor gäller:

- Vercel Preview av grenen `stripe-preview` (aldrig Production, andra grenar, Development eller lokalt),
- en fiktiv e-postadress direkt under `exempel.example` (t.ex. `test@exempel.example`),
- en ärendereferens i serien `INV-ÅÅÅÅ-9xxxxx` (sex siffror som börjar på 9).

Serien `INV-ÅÅÅÅ-9xxxxx` är reserverad: verkliga ärenden med andra verifieringssätt avvisas i den serien.
Databasen kräver samma serie för `test_drill` (migreringen `suppression-test-drill-schema.sql`, som måste köras före
driftsättningen – annars nekas alla administrationsanrop eftersom auditraden inte kan skrivas). Övningsspärren tas
bort med en vanlig `withdraw` med bekräftelse.
