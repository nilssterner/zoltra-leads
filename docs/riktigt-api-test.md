# Begränsat test mot riktiga Google Places och Claude (lokalt)

Testdata gäller alltid som standard i `next dev`. Riktiga anrop sker bara i ett uttryckligt lokalt testläge, med fasta tak per dag som inte går att höja med miljövariabler:

| Tak (per dag, svensk tid) | Testläge |
|---|---|
| Google-anrop (geokodning + Places), totalt | 5 |
| Claude-anrop, totalt | 3 |
| Leadsökningar per konto | 2 |
| Claude-anrop per konto | 3 |

Testlägets räknare hålls isär från övriga (`livetest:`-nycklar i `daily_caps`). Reservationen sker innan något anrop görs: en sökning som inte ryms nekas utan kostnad. Systemmejl skickas aldrig lokalt, inte heller i testläget; de syns på `/testmejl`.

## Förberedelser (manuellt)

1. **Google Cloud:** skapa en API-nyckel som bara får använda *Places API (New)* och *Geocoding API*. Sätt en kvot per dag på båda API:erna (t.ex. 10 anrop/dag) och ett budgetlarm.
2. **Anthropic Console:** skapa en API-nyckel i en egen arbetsyta med en låg utgiftsgräns.
3. I `.env.development.local` (gitignorerad), ändra:
   ```
   ZOLTRA_MOCK_EXTERNAL=
   ZOLTRA_LIVE_TEST=1
   GOOGLE_PLACES_API_KEY=<nyckel>
   ANTHROPIC_API_KEY=<nyckel>
   ```
4. Starta om `npm run dev`.

## Testplan (4 Google-anrop, 3 Claude-anrop)

Logga in med testkontot. Ange **exakt en bransch** per sökning: en sökning kostar 1 geokodning + 1 Places-anrop per bransch + 1 Claude-rankning.

1. Sökning 1: en bransch, t.ex. "bageri" i Falköping (2 Google, 1 Claude).
2. Sökning 2: en annan bransch/ort (2 Google, 1 Claude).
3. Skapa mejlförslag för ett av företagen (1 Claude).

Kontrollera:

- att företagsnamn, adress, telefon och webbplats stämmer med Google Maps
- att inga företag visas två gånger och att alla ligger inom radien
- att e-post bara visas om den faktiskt står på företagets webbplats
- att mejlen inte påstår något som inte finns i underlaget (personnamn, siffror, kunder, behov)
- att de tre förslagen skiljer sig åt och följer vald ton, längd och språk
- att krediterna dras med 10 respektive 1

Observera att e-postsökningen hämtar upp till 20 riktiga företagswebbplatser per sökning (gratis, men det är riktiga förfrågningar).

## Kostnad

Varje anrop loggas i terminalen (`[zoltra-kostnad] …`) och i tabellen `api_cost_log` (utan personuppgifter):

```sql
SELECT operation, item, SUM(calls) AS anrop, SUM(input_tokens) AS input, SUM(output_tokens) AS output, SUM(estimated_usd) AS usd
FROM api_cost_log WHERE live_test GROUP BY 1, 2;
```

Priserna i `lib/apiCosts.ts` är preliminära och måste verifieras. Hela testet beräknas kosta under 0,30 USD, före Googles gratiskvoter.

## Efter testet

Återställ `ZOLTRA_LIVE_TEST=` och `ZOLTRA_MOCK_EXTERNAL=1`, töm API-nycklarna och starta om `npm run dev`.
