# Mejlutkast till SCB – användning av företagsregistret i Zoltra Leads

**Mottagare:** scbforetag@scb.se (adress enligt `docs/scb-integration.md` – kontrollera före utskick)
**Avsändare:** Zoltra Handelsbolag, nils@zoltra.se
**Status:** utkast, inte skickat. Svaret sparas med datum och hänvisas till i `docs/scb-integration.md`.

---

**Ämne:** Förfrågan om villkor för användning av API:et för företagsregistret i en kommersiell tjänst

Hej,

Zoltra Handelsbolag (org.nr 969804-6092) utvecklar Zoltra Leads, en webbtjänst för svenska företag som söker nya
företagskunder. Tjänsten hämtar uppgifter om arbetsställen via SCB:s API för det allmänna företagsregistret med vår
API-nyckel. Vi har tidigare fått muntliga besked och vill nu be om ett skriftligt svar innan vi lanserar tjänsten med
betalande kunder.

**Så använder vi uppgifterna i dag**
- Kunden söker på kommun och bransch. Vi visar namn, besöksadress, organisationsnummer, bransch och storleksklass för
  arbetsställen, och därefter telefonnummer och e-postadress som finns registrerade hos er.
- Arbetsställen med reklamspärr visas inte, spärrade telefonnummer och e-postadresser visas inte, och enskilda
  näringsidkare visas inte. Okända spärrkoder behandlas som spärrade.
- Under resultaten anges: "Källa: SCB:s allmänna företagsregister. Egen bearbetning av Zoltra."
- Sökresultaten sparas i kundens sökhistorik i 30 dagar. Kunden kan spara enskilda företag i en egen lista, och kan
  ladda ner en kopia av sina egna uppgifter (inklusive sparade företag) enligt dataskyddsförordningen.
- Uppgifter från registret om mottagaren skickas inte till den AI-tjänst som skriver mejlförslag.
- Sparade företag kontrolleras dagligen mot registret, så att nytillkomna spärrar respekteras.

**Våra frågor**
1. Får uppgifterna användas i en kommersiell tjänst där betalande kunder söker och visar uppgifterna?
2. Får uppgifterna lagras hos oss för kundens räkning – i en sökhistorik i 30 dagar och i kundens egen lista över
   sparade företag så länge kunden vill?
3. Får kunden exportera uppgifter om sparade företag, till exempel som en CSV-fil för eget bruk, och finns det
   begränsningar för hur kunden får använda eller vidarebefordra dem?
4. Uppfyller vår källhänvisning era krav, och vilken licens gäller för uppgifterna från API:et?
5. Får API-nyckeln användas av vår server för att betjäna många kunder, eller krävs ett annat avtal?
6. Reklamspärr och spärrkoder: innebär en reklamspärr att arbetsstället inte får visas alls i en tjänst för
   prospektering, eller bara att det inte får kontaktas för direktreklam? Stämmer vår tolkning att endast kod 1 tillåter
   kontakt för reklam, telefon och e-post?
7. Gäller några ytterligare villkor för telefonnummer och e-postadresser i registret, till exempel för funktionsadresser
   som kan gå till enskilda personer?
8. Finns det andra begränsningar för vidareförmedling som vi bör känna till?

Vi bifogar gärna mer information om tjänsten och anpassar den efter era villkor.

Med vänliga hälsningar
Nils Sterner
Zoltra Handelsbolag
nils@zoltra.se

---

**Internt (skickas inte):** frågorna motsvarar A6 i `docs/legal-review-2026.md` och punkterna 1–3 och 6 under "Måste
verifieras manuellt" i `docs/scb-integration.md`. Svaret avgör C2, sökhistorik utan `ZOLTRA_SEARCH_HISTORY_UNVERIFIED`
och om CSV-export kan byggas.
