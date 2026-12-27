# Artikel 14-information till kontaktpersoner – UTKAST

## Hur informationen kan lämnas (fakta och alternativ)
- Zoltra har **ingen** kontaktkanal till kontaktpersonerna: tjänsten skickar inga mejl (utskick är avstängt) och
  kontaktuppgifterna kommer från SCB:s register eller företagens webbplatser.
- I dag finns informationen i integritetspolicyn, avsnittet "Till dig som är kontaktperson" (`/integritet`), och
  invändningar tas emot på nils@zoltra.se (rutin: `docs/gdpr-invandningar.md`).
- **Alternativ att bedöma (jurist):**
  1. Undantaget i artikel 14.5 b (oproportionerlig ansträngning), med informationen offentligt tillgänglig, en
     intresseavvägning och skyddsåtgärder (spärrar, invändningar, 28 dagars lagring).
  2. Kräva i användarvillkoren att kunden lämnar information i sitt första meddelande (kunden ansvarar för sina
     utskick); Zoltra tillhandahåller en färdig text (nedan).
  3. En publik sida, till exempel `/kontaktperson`, med informationen och ett sätt att invända (kräver kodändring).

## Föreslagen text för kundens första meddelande (alternativ 2)
"Jag hittade era kontaktuppgifter i SCB:s företagsregister [eller på er webbplats] med hjälp av tjänsten Zoltra Leads.
Vill ni inte bli kontaktade igen räcker det att svara på detta mejl. Information om behandlingen finns på
zoltraleads.se/integritet."

## Innehåll som informationen ska omfatta (artikel 14.1–14.2)
Personuppgiftsansvarig och kontakt · ändamål och rättslig grund · kategorier av uppgifter (företagets namn, adress,
telefonnummer, e-post) · mottagare · överföring till tredje land · lagringstid (högst 28 dagar för uppgifter från SCB i
Zoltra) · rätten att invända och övriga rättigheter · rätten att klaga till IMY · källa (SCB:s företagsregister eller
företagets webbplats) · att inget automatiserat beslutsfattande sker.

## Invändningar – vad som redan fungerar (fakta)
En invändning registreras som hash i spärrlistan och respekteras vid sökning, kontaktuppslag, sparande, i Pipeline, i
mejlhistoriken och i exporten; utskick från Zoltra finns inte. Detaljer och tester: `docs/gdpr-invandningar.md`.
