# Invändningar mot direktmarknadsföring (GDPR artikel 21.2–3) – spärrade kontaktuppgifter

> **Production får INTE aktiveras ännu.** Etapp 1 saknar skydd vid återställning av databasen: återställs en äldre
> säkerhetskopia försvinner spärrar som lagts in efter kopian, och Zoltra kan då börja lämna ut spärrade uppgifter igen.
> Production aktiveras först när etapp 2 är klar: ett externt ankare (löpnummer utanför databasen) och en grind som
> stoppar utlämning tills spärrlistan har återställts och kontrollerats. Till dess används funktionen bara i Preview
> och lokalt.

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

3. **Registrera spärren.** I etapp 1 går det bara mot den lokala databasen:
   - Kommando: `ZOLTRA_SUPPRESSION_KEY=… npm run db:suppress -- --kind email --ref INV-2026-001 --verified-by email_reply`.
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

- [ ] Externt ankare och grind vid återställning av databasen (se rutan överst).
- [ ] Juridiskt beslut: ska kundernas fält i sparade leads och mejlhistorik raderas eller bara maskeras? Behövs ett biträdesavtal i villkoren?
- [ ] Juridiskt beslut: ska kunderna underrättas med mejl utöver informationen i appen?
- [ ] Beslut om vem som får köra registreringen mot Production, och hur körningen loggas.
- [ ] Integritetspolicyn: invändningar respekteras utan intresseavvägning, spärrlistan sparas som hash, och rutinen beskrivs.
- [ ] Spärrkontroll i utskick och uppföljningar innan Gmail/Outlook aktiveras (`/api/send`, `/api/sequences/[id]/enroll`, cron-jobbet för uppföljningar).
