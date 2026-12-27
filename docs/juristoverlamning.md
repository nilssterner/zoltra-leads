# Juristöverlämning – Zoltra Leads (27 december 2026)

> **Ersatt av `docs/juristpaket/index.md`** efter juristens bedömning med sex krav. Denna fil behålls som bakgrund.

Zoltra Leads är en svensk B2B-tjänst (Zoltra Handelsbolag, org.nr 969804-6092) som söker företag i SCB:s
företagsregister, skriver mejlförslag med AI och säljer månadsabonnemang till svenska företag via Stripe.
Texterna är utkast och visas med en utkastmarkering tills ni har godkänt dem. Inget i detta underlag är ett juridiskt
ställningstagande.

**Att granska:** `/villkor` (version 2026-12-27), `/integritet` (2026-12-27), `/abonnemangsvillkor` (2026-12-21),
`/cookies` och köprutan. Bakgrund och fakta: `docs/legal-review-2026.md` (avsnitt 8–10), invändningar från
kontaktpersoner: `docs/gdpr-invandningar.md`, SCB: `docs/scb-forfragan.md`.

## Leverantörer som faktiskt används (enligt koden)

| Leverantör | Används till | Personuppgifter |
|---|---|---|
| Vercel | drift, funktioner, cron, loggar, Blob-lagring (spärrlistans ankare) | all trafik, loggar |
| Neon | databas | alla uppgifter i tjänsten |
| Anthropic | AI-mejlförslag | företagsprofil, erbjudande, instruktioner (inga mottagaruppgifter från SCB) |
| Stripe | betalning, abonnemang | e-post, konto-id, betalnings- och faktureringsuppgifter |
| Resend | systemmejl och driftaviseringar | e-postadresser och innehåll i systemmejl |
| SCB | källa (inte biträde) | – |
| Företagens webbplatser | komplettering av kontaktuppgifter | – |
| GitHub Actions (reservkörning, avstängd) | anropar en skyddad cron-endpoint | inga |

Gmail, Outlook och Google Places är avstängda vid lanseringen.

## Frågor som kräver beslut (i prioritetsordning)

1. **Rättslig grund** för köpkontroll, granskningsärenden, aviseringar och auditlogg (`/integritet`, avsnittet om
   ändamål; JURIST-kommentar). Lagringstid för granskningsärenden och auditlogg – förslag i `legal-review` 8.3.
2. **Biträdesavtal och överföringar** för Vercel, Neon, Anthropic, Stripe och Resend: vilka avtal och vilken
   överföringsmekanism (USA) gäller, och räcker policyns text (`/integritet`, mottagare och överföring).
3. **Roll för kundernas sparade leads och mejlhistorik:** personuppgiftsansvarig eller biträde? Är Zoltra biträde
   behövs ett biträdesavtal (artikel 28.3: föremål, varaktighet, art och ändamål, typer av uppgifter, instruktioner,
   sekretess, säkerhet, underbiträden, bistånd, radering och återlämnande, revision). Utkast tas fram efter beslut.
4. **Kontaktpersoner i sökresultaten:** informationsskyldighet (artikel 14), rättslig grund, ansvarsfördelning mot
   kunden och reglerna för direktmarknadsföring till företag (`/villkor`, `/integritet`, `gdpr-invandningar`).
5. **SCB:** skriftligt besked om kommersiell användning och lagring i högst 30 dagar (uppgift från ägaren), om en ny
   hämtning förnyar tiden, export och vidareförmedling (`scb-forfragan`). Zoltra rensar i dag efter 28 dagar från
   första lagringen och exporterar inga registeruppgifter.
6. **Exporten och raderingen:** räcker exporten utan SCB-uppgifter för dataportabilitet, och får radering vänta tills
   ett uppsagt abonnemang har avslutats (`/integritet`, rättigheter; JURIST-kommentar).
7. **Abonnemangsvillkoren:** ångerrätt för enskilda firmor, återbetalning och tidsfrist, uppsägning vid tvist och
   avgifter, och om stycket om tidigare introduktionsabonnemang behövs (`/abonnemangsvillkor`; JURIST-kommentarer).
8. **Villkorsändringar:** ska befintliga användare godkänna nya versioner, och hur ska ändringar meddelas?
9. **Företagets adress:** gatunummer saknas.

## Vad användarna behöver informeras om (efter godkända texter)

- Nya versioner av användarvillkoren och integritetspolicyn.
- Att uppgifter från SCB i sparade leads och mejlhistorik tas bort efter 28 dagar – leads som redan är äldre rensas
  vid första körningen efter lanseringen (status och anteckningar finns kvar).
