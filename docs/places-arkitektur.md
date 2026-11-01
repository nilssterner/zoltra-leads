# Zoltra – leaddata: Google Places, licenser och arkitektur

**Status:** beslutsunderlag 28 oktober 2026. Inte juridisk rådgivning. Ingen lagring eller AI-flöde är ändrad.

## 1. Var Google Places-data används i dag

Hämtas med Text Search (New), fältmask i `app/api/find-leads/route.ts`, plus Geocoding för orten.

| Fält | Visas | AI-rankning (Anthropic) | Mejlförslag (Anthropic) | Sparas | Export |
|---|---|---|---|---|---|
| `id` (place_id) | – | Ja (som id) | – | `lead_contacts.place_id` | Ja |
| `displayName` | Ja | Ja | Ja (`prospectName`, leadContext) | `lead_contacts.name`; historikens `form_data` | Ja |
| `formattedAddress` | Ja | Ja | Ja (leadContext) | `lead_contacts.address` | Ja |
| `nationalPhoneNumber` | Ja | – | Ja (leadContext) | `lead_contacts.phone` | Ja |
| `websiteUri` | Ja | – | Ja (`prospectWebsite`, leadContext) | `lead_contacts.website`; historiken | Ja |
| `rating`, `userRatingCount` | Betyg | Ja | Ja ("Betyg på Google") | Nej | Nej |
| `location` | Avstånd | Avstånd | – | Nej | Nej |
| `googleMapsUri` | Länk | – | – | Nej | Nej |
| Geocoding (ortens lat/lng) | – | – | – | Nej | Nej |

AI-svaren (rankningsmotivering och mejltext) bygger på fälten ovan, och mejltexten sparas i historiken. Det kan räknas som innehåll som skapats av Google Maps-innehåll.

## 2. Datakällor

| Källa | Exempel | Rättigheter |
|---|---|---|
| **Google Places** | Namn, adress, telefon, webbplats, betyg, position, place_id | Enligt Google Maps Platform-villkoren (avsnitt 3) |
| **Användarens egna uppgifter** | Företagsprofil, sökkriterier, anteckningar, status, egna redigeringar, manuellt inskrivna kunder (`place_id` saknas) | Användarens; Zoltra behandlar enligt avtal |
| **Företagets egen webbplats** | E-postadress (mailto eller samma domän) | Inte Google-data. Webbplatsens villkor och dataskydd gäller (fråga M i `juridisk-granskning.md`) |
| **Självständigt licensierad källa** | Finns inte i dag | Enligt licensavtalet |

**Gränsfall:** när användaren väljer ett lead fylls formuläret i med Places-uppgifter. Det som sedan sparas i historiken är då Google-data, inte användarens egna uppgifter, även om användaren kan redigera det. En `data_source` per fält saknas i dag. Inför den först när modellen är bestämd.

## 3. Villkoren

**Bekräftat från officiell källa:**
- [Places API-policyn](https://developers.google.com/maps/documentation/places/web-service/policies), senast uppdaterad 2026-10-27:
  - Places-innehåll får inte förhämtas, cachas eller lagras utöver uttryckliga undantag.
  - **place_id får lagras utan tidsgräns.**
  - Visas data utan Google-karta krävs Googles logotyp; texten "Google Maps" godtas när utrymmet är begränsat.
  - Tredjepartsattributioner som Google lämnar måste visas.
  - Policyn säger inget särskilt om att använda Places-data med AI i allmänhet.

**Inte verifierat:** sidorna nedan renderas med JavaScript och kunde inte läsas fullt. Uppgifterna kommer från sökutdrag och **måste läsas i aktuell lydelse**:
- [Google Maps Platform Terms of Service](https://cloud.google.com/maps-platform/terms), avsnitt 3.2.3 enligt utdragen:
  - (a) ingen export, extrahering eller skrapning av Google Maps-innehåll för användning utanför tjänsterna
  - (b) ingen cachning utöver vad tjänstespecifika villkor tillåter
  - (c) inget innehåll som skapas från Google Maps-innehåll
  - förbud mot att använda innehållet för att träna eller förbättra AI-modeller
- [EEA Terms of Service](https://cloud.google.com/terms/maps-platform/eea) och [EEA Service Specific Terms](https://cloud.google.com/terms/maps-platform/eea/maps-service-terms): egna villkor för kunder i EES. Utdragen bekräftar att place_id får cachas enligt dokumentationen. Kontrollera vilken version som gäller ett svenskt bolag och vad den säger om Places.
- [Service Specific Terms](https://cloud.google.com/maps-platform/terms/maps-service-terms): enligt utdragen tillåts kombination med språkmodeller uttryckligen bara i produkten Maps Grounding Lite. För Places är frågan inte reglerad uttryckligen.

**Bedömning, preliminär:**

| Användning | Risk |
|---|---|
| Visa sökresultat tillfälligt | Låg, med attribuering (texten är nu tillagd) |
| Spara place_id | Låg (uttryckligen tillåtet) |
| Spara namn, adress, telefon och webbplats i sparade leads och historik | **Hög** (cachning/lagring) |
| Export av sparade leads | **Hög** (export utanför tjänsten) |
| Skicka Places-data till Anthropic för rankning och mejl | **Oklar till hög** ("inget innehåll skapat från…"). Ingen träning sker, men förbudet kan vara bredare |

## 4. Alternativ

**A. Google Places inom tillåtna gränser**
- Sök och visa resultat tillfälligt med attribuering.
- Spara bara place_id och användarens egna uppgifter (status, anteckningar, egna kontaktuppgifter).
- Pipelinen hämtar namn och adress på nytt via Place Details när den visas, vilket ger en kostnad per visning och kräver cachning i klienten under sessionen.
- **AI:** antingen bekräftar Google skriftligt att Places-data får skickas till Anthropic, eller så får AI bara användarens uppgifter (användaren bekräftar eller skriver in kundens namn och webbplats) och rankningen blir regelbaserad (avstånd, betyg, bransch).
- Exporten innehåller bara place_id och egna uppgifter.
- **För:** inga nya leverantörer. **Emot:** svagare AI-rankning, kostnad för Place Details, osäkerheten kring AI kvarstår.

**B. Separat licensierad källa**
- Företagsdata (organisationsnummer, namn, adress, bransch/SNI, ofta webbplats och telefon) från en källa vars licens uttryckligen tillåter lagring, export och AI-bearbetning.
- Exempel att utvärdera:
  - Bolagsverkets öppna data ("värdefulla datamängder")
  - SCB:s Företagsregister
  - kommersiella leverantörer av företagsinformation
- Licens, pris och innehåll har inte kontrollerats för någon av dem.
- **För:** sparade leads, export och AI blir hållbara, och organisationsnumret är en stabil nyckel. **Emot:** kostnad och avtal, sämre data om lokala verksamheter (betyg, öppettider), ny integration.

## 5. Rekommendation

**B som grund, med Google Places som valfritt komplement inom gränserna i A.**
1. Licensierad källa för det som sparas, exporteras och skickas till AI: identitet, adress, bransch, webbplats.
2. Google Places, om det behålls, bara för tillfällig visning med attribuering samt place_id för en länk till Google Maps. Betyg visas men skickas inte till AI eller lagras.
3. E-postadresser hämtas som i dag från företagets egen webbplats, efter juridisk bedömning (fråga M).
4. Pipeline och sparade leads bygger på licensierad data och användarens egna uppgifter.

Så behålls relevanta förslag, personliga mejl, sparade leads och pipeline utan att de mest riskfyllda användningarna av Google-data förekommer.

**Om B inte hinns med före lansering:** kör A strikt, med AI bara på användarens egna uppgifter, eller avvakta skriftligt besked från Google. Lansera inte med nuvarande lagring och export av Places-data.

## 6. Måste bekräftas före lansering

**Av Google**, via Google Maps Platform-försäljning eller support, skriftligt:
1. Vilka villkor (globala eller EES) gäller för Zoltra Handelsbolag, och vilken version?
2. Får Places-data (namn, adress, betyg) skickas till en extern AI-tjänst för rankning och mejlförslag om ingen träning sker? Räknas AI-svaret som "content created from Google Maps Content"?
3. Får namn, adress, telefon och webbplats sparas när användaren själv sparar ett lead? Tidsgräns?
4. Godtas textattribueringen "Google Maps" i resultatlistan, eller krävs logotypen?
5. Gäller några begränsningar för B2B-prospektering eller marknadsföring?

**Av juridisk rådgivare:**
1. Villkorens innebörd och om de går att förena med funktionerna (punkt 1–3 ovan).
2. Licensvillkor för vald källa i alternativ B (lagring, export, AI, vidareförmedling till användare).
3. Hämtning av e-post från webbplatser (fråga M) och personuppgiftsansvar för leads (fråga A).

## 7. Gjort nu (säkert och reversibelt)

- Attribueringstexten "Företagsuppgifter från Google Maps" visas under sökresultaten.
- `npm run db:places-inventory` räknar, skrivskyddat, sparade leads med och utan place_id och historik med kunduppgifter. Underlag för rensning eller migrering när beslutet är fattat. Lokalt finns 0 sådana rader.
