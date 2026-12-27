# Leverantörer, underbiträden och överföringar (inventering 27 december 2026)

Bygger på koden och konfigurationen i repot. **Ingen kolumn om avtal, region eller överföringsmekanism är verifierad** –
uppgifterna ska hämtas från leverantörernas avtal och kontoinställningar och arkiveras med datum.

| Leverantör | Roll | Uppgifter (enligt koden) | Biträdesavtal | Region och lagring | Överföringsmekanism |
|---|---|---|---|---|---|
| Vercel | drift, funktioner, cron, Blob-lagring (spärrlistans ankare), runtime-loggar | all trafik, IP, loggar | **ej verifierat** | **ej verifierad** (funktionsregion och loggar) | **ej verifierad** (USA) |
| Neon | databas | alla uppgifter i tjänsten | **ej verifierat** | **ej verifierad** (projektets region) | **ej verifierad** |
| Anthropic | AI-mejlförslag | företagsprofil, erbjudande, instruktioner; inga mottagaruppgifter från SCB | **ej verifierat**; villkor om att data inte används för träning ska kontrolleras | **ej verifierad** | **ej verifierad** (USA) |
| Stripe | betalning, abonnemang (Live inte aktiverat) | e-post, konto-id, betalnings- och faktureringsuppgifter | **ej verifierat**; roll (biträde eller självständigt ansvarig) ska bedömas | **ej verifierad** | **ej verifierad** (USA) |
| Resend | systemmejl (bekräftelse, återställning, aviseringar) | e-postadress, mejlens innehåll | **ej verifierat** | **ej verifierad** | **ej verifierad** (USA) |
| GitHub (Actions) | reservkörning av den dagliga rensningen (avstängd) | inga personuppgifter (anropar en skyddad endpoint) | troligen inte nödvändigt – bekräfta | – | – |

**Inte leverantörer av personuppgiftsbehandling:** SCB (källa), företagens webbplatser (källa vid komplettering).
**Avstängda vid lanseringen:** Gmail och Outlook (OAuth, utskick), Google Places (leadkälla).

## Att hämta per leverantör
1. Biträdesavtal (DPA) och datum då det godtogs.
2. Lista över underbiträden.
3. Region för lagring och behandling för Zoltras projekt.
4. Överföringsmekanism för USA (till exempel EU–US Data Privacy Framework eller standardavtalsklausuler).
5. För Anthropic: villkor om lagring och användning av data i API-anrop.
