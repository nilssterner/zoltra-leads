# Mejlutkast till SCB – användning av företagsregistret i Zoltra Leads

**Mottagare:** scbforetag@scb.se (adress enligt `docs/scb-integration.md` – kontrollera före utskick)
**Avsändare:** Zoltra Handelsbolag, nils@zoltra.se
**Status:** utkast, inte skickat (uppdaterat 27 december 2026). Svaret sparas med datum och hänvisas till i
`docs/scb-integration.md`. Skickas manuellt av Nils – inget skickas automatiskt.

---

**Ämne:** Begäran om skriftligt besked – kommersiell användning av API:et för företagsregistret

Hej,

Zoltra Handelsbolag (org.nr 969804-6092) utvecklar Zoltra Leads, en webbtjänst för svenska företag som söker nya
företagskunder. Tjänsten hämtar uppgifter om arbetsställen via SCB:s API för det allmänna företagsregistret med vår
egen API-nyckel. Vi har tidigare fått besked om att uppgifterna får lagras i högst 30 dagar. Innan vi lanserar tjänsten
för betalande kunder ber vi om ett skriftligt svar på frågorna nedan.

**Så fungerar tjänsten**
1. Kunden söker på kommun och bransch. Vi visar namn, besöksadress, organisationsnummer, bransch och storleksklass för
   arbetsställen. Telefonnummer och e-postadress hämtas först när kunden öppnar ett enskilt företag.
2. Spärrar: arbetsställen med reklamspärr visas inte alls. Spärrade telefonnummer och e-postadresser lämnas inte ut.
   Om e-posten är spärrad söker vi inte heller upp någon adress på företagets webbplats, och tjänsten låter då inte
   kunden skapa ett mejlförslag till företaget. Vi tolkar endast kod 1 som "ingen spärr"; alla andra koder, och
   saknade eller okända värden, behandlas som spärr.
3. Enskilda näringsidkare (organisationsnummer som är ett personnummer) visas, sparas och kontrolleras inte.
4. Lagring: sökresultat i kundens sökhistorik och uppgifter från registret i kundens sparade företag tas bort senast
   28 dagar efter att de först lagrades hos oss. Kundens egen status och anteckningar finns kvar.
5. Sparade företag kontrolleras dagligen mot registret, så att nytillkomna spärrar respekteras.
6. Kunden kan ladda ner en kopia av sina egna uppgifter. Uppgifter från registret ingår **inte** i nedladdningen, och
   det finns ingen export av sökresultat.
7. Uppgifter från registret om mottagaren skickas inte till den AI-tjänst som skriver mejlförslag. Tjänsten skickar
   inga mejl själv.
8. Under resultaten anges: "Källa: SCB:s allmänna företagsregister. Egen bearbetning av Zoltra."

**Våra frågor**
1. Får uppgifterna användas i en kommersiell tjänst där betalande kunder söker och visar dem?
2. Lagring: bekräftar ni att uppgifterna får lagras hos oss i högst 30 dagar? Räknas tiden från första hämtningen,
   eller börjar den om när samma uppgifter hämtas på nytt från API:et (till exempel vid den dagliga kontrollen)?
3. Får uppgifterna lagras för kundens räkning, i kundens sökhistorik och lista över sparade företag, inom samma
   tidsgräns?
4. Export: får kunden exportera eller kopiera uppgifter om enskilda företag för eget bruk, eller ska all export av
   registeruppgifter vara avstängd, som i dag?
5. Spärrkoder: stämmer det att endast kod 1 betyder "ingen spärr" för reklam, telefon och e-post? Vilka övriga koder
   finns, och vad betyder de?
6. Reklamspärr: innebär den att arbetsstället inte får visas alls i en tjänst för prospektering, eller bara att det
   inte får kontaktas med direktreklam?
7. E-postspärr: räcker det att vi inte lämnar ut adressen och inte låter kunden skapa mejlförslag, eller krävs något
   mer?
8. Gäller ytterligare villkor för telefonnummer och e-postadresser i registret, till exempel funktionsadresser som kan
   gå till enskilda personer?
9. Uppfyller vår källhänvisning era krav, och vilken licens gäller för uppgifterna från API:et?
10. Får API-nyckeln användas av vår server för att betjäna många kunder, eller krävs ett annat avtal?
11. Finns det andra begränsningar för vidareförmedling som vi bör känna till?

Vi skickar gärna mer information om tjänsten och anpassar den efter era villkor.

Med vänliga hälsningar
Nils Sterner
Zoltra Handelsbolag
nils@zoltra.se

---

**Internt (skickas inte):** frågorna motsvarar A6 i `docs/legal-review-2026.md`, krav 3 i `docs/juristpaket/index.md`
och punkterna under "Måste verifieras manuellt" i `docs/scb-integration.md`. Fråga 2 avgör om 28-dagarsgränsen räknas
rätt (i dag från första lagringen, `lib/leads/scbRetention.ts`). Fråga 5 avgör tolkningen i `lib/leads/scbCodes.ts`.
