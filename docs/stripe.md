# Stripe-abonnemang i Zoltra (testläge)

**Status:** förberett 28 oktober 2026. Inga Stripe-nycklar är satta, så betalplanerna visas som "Går inte att teckna ännu" och inga Stripe-anrop görs.

## Svensk B2B-prissättning (2026-12-01)

- Pro 899 kr och Premium 1 499 kr per månad **exklusive** moms (`lib/plans.ts`). Stripe-priserna ska ha
  `tax_behavior: exclusive` och exakt de beloppen; priser inklusive moms avvisas (`priceMismatch`).
- Fast svensk moms 25 %: `STRIPE_TAX_RATE_SE` (Tax Rate: aktiv, 25 %, exklusive, land SE – kontrolleras före varje
  Checkout) läggs som `subscription_data.default_tax_rates`, så den följer abonnemangets alla fakturor även efter
  planbyte i kundportalen. `STRIPE_AUTOMATIC_TAX` får inte vara satt (då stängs kassan), så momsen läggs på en gång.
- Checkout samlar in företagsnamn (`name_collection.business`), faktureringsadress (krävs) och valfritt
  momsregistreringsnummer. Kunden bekräftar i köprutan att köpet görs för ett svenskt företag.
- **Begränsning:** Stripe Checkout kan inte begränsa faktureringslandet före betalning, och Stripe verifierar inte
  företagsstatus (momsregistreringsnummer kontrolleras bara till formatet vid betalning, mot myndighetsregister i
  efterhand). Före betalning bygger regeln på kundens bekräftelse och villkoren.
- **Kontroll efter Checkout** (`lib/billing/webhook.ts`): är faktureringslandet i `checkout.session.completed`
  eller på fakturan (`customer_address`) inte `SE`, eller saknas det, registreras händelsen som `billing_country` i
  `billing_reviews` och fakturan ger inga betalda förmåner (`paid_through` ändras inte). Så länge en sådan avvikelse
  är ohanterad (`resolved_at IS NULL`) ger inga fakturor förmåner. Ingen automatisk återbetalning: avvikelsen
  hanteras manuellt (säg upp och återbetala i Stripe, eller sätt `resolved_at` efter kontroll – förmånerna gäller
  då från nästa betalda faktura).
- Gamla pris-id (inklusive moms) kan anges efter komma i `STRIPE_PRICE_PRO`/`STRIPE_PRICE_PREMIUM` så att befintliga
  abonnemang känns igen; alla testabonnemang på de gamla priserna är avslutade.


## Flöde

1. **Prissidan:** användaren väljer Pro eller Premium. Knappen visas bara när servern rapporterar att planen är köpbar (`/api/billing/status`).
2. **Köpruta:** användaren anger
   - privatperson eller företag
   - godkännande av abonnemangsvillkoren
   - samtycke till att abonnemanget och krediterna börjar gälla direkt
   
   Valen sparas i `billing_consents` med villkorsversion och Checkout-id.
3. **Checkout** (`/api/billing/checkout`):
   - en Stripe-kund per konto (`metadata.userId`, idempotensnyckel)
   - `client_reference_id` och `subscription_data.metadata.userId` sätts av servern
   - företag får fält för momsregistreringsnummer
   - Stripe Tax är valfritt (`STRIPE_AUTOMATIC_TAX=1`)
4. **Returadressen** `/?betalning=klar` visar bara "betalningen behandlas" och läser statusen från servern. **Planen aktiveras aldrig från klienten eller returadressen.**
5. **Webhook** (`/api/stripe/webhook`): signaturen kontrolleras med `STRIPE_WEBHOOK_SECRET` och händelsen tillämpas i en transaktion.
6. **Kundportal** (`/api/billing/portal`), under Konto → Abonnemang: uppsägning, byte av plan och betalningsuppgifter.

## Regler på servern

- **Betalplan gäller bara när** planen är köpbar (eller `enabled`), status är `active` eller `trialing`, perioden pågår och `paid_through ≥ current_period_end`. `paid_through` sätts bara av `invoice.paid`.
- **Krediter:** förbrukningen räknas per `period_start`. En ny betald period ger nya krediter, och samma period kan inte ge krediter två gånger.
- **Idempotens:** `stripe_events` registreras i samma transaktion som ändringen. Samtidiga dubbletter blir `duplicate`.
- **Felordning:**
  - Abonnemangsraden låses, och händelser äldre än `stripe_event_at` ignoreras.
  - En händelse som ännu inte kan kopplas till ett konto ger svar 500, så att Stripe skickar den igen.
- **Isolering:** kunden avgör vilket konto som påverkas. En kund som redan tillhör ett konto kopplas aldrig om, och metadata med en annan användare ignoreras.
- **Händelser:**

| Händelse | Effekt |
|---|---|
| `checkout.session.completed` | Kopplar kund och abonnemang |
| `customer.subscription.created/updated/deleted/paused/resumed` | Plan efter pris-id, status, period och uppsägning vid periodens slut. Okänt pris ignoreras |
| `invoice.paid` / `invoice.payment_succeeded` | Perioden räknas som betald |
| `invoice.payment_failed` | Markeras för gränssnittet. Status `past_due` ger Free tills betalningen lyckas |
| `charge.refunded`, `charge.dispute.created/closed` | Sparas i `billing_reviews` för manuell granskning. Plan och krediter ändras inte automatiskt |

- **Byte av plan** under samma period: den nya gränsen gäller direkt och förbrukningen finns kvar. En nedgradering till lägre gräns än förbrukat ger 0 kvar.
- **Uppsägning:** planen gäller till periodens slut. Därefter (`deleted`) gäller Free.
- **Kontoradering** nekas med 409 så länge ett abonnemang är aktivt och inte uppsagt.
- **Nycklar:**
  - Lokalt och i test accepteras bara `sk_test_`.
  - `sk_live_` kräver produktionsbygge och `ZOLTRA_STRIPE_LIVE=1`.
  - Inga nycklar finns i klientkod.

## Moms och priser

Gällande priser (2026-12-21): **Pro 899 kr/mån och Premium 1 499 kr/mån exklusive moms**, med fast svensk moms 25 %
(1 123,75 kr respektive 1 873,75 kr inklusive moms). Se "Svensk B2B-prissättning" ovan. Inga rabatter eller
rabattkoder: introduktionserbjudandet har upphört (se nedan).

## Stripe-inställningar som saknas (testläge, manuellt)

1. Ett Stripe-konto med testläge. Kopiera `sk_test_…` till `STRIPE_SECRET_KEY`.
2. Produkter och priser:
   - **Pro:** 899 kr/mån, SEK, återkommande varje månad.
   - **Premium:** 1 499 kr/mån.
   
   Sätt pris-id:n i `STRIPE_PRICE_PRO` och `STRIPE_PRICE_PREMIUM`. Ange momsbehandling enligt beslutet ovan.
3. **Kundportalen** (Settings → Billing → Customer portal):
   - Tillåt uppsägning vid periodens slut, byte mellan Pro och Premium samt uppdatering av betalningsuppgifter.
   - Ange länkar till villkor och integritetspolicy.
4. **Webhook lokalt:** `stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,customer.subscription.paused,customer.subscription.resumed,invoice.paid,invoice.payment_succeeded,invoice.payment_failed,charge.refunded,charge.dispute.created,charge.dispute.closed`
   
   Sätt `whsec_…` som `STRIPE_WEBHOOK_SECRET`.
5. Valfritt: Stripe Tax (`STRIPE_AUTOMATIC_TAX=1`), kvittomejl, Smart Retries och dunning-inställningar för misslyckade betalningar.
6. Testkort: `4242 4242 4242 4242` (lyckas) och `4000 0000 0000 0341` (misslyckas vid förnyelse).

## Introduktionserbjudandet har upphört (2026-12-21)

Erbjudandet (20 % de två första månaderna) är borttaget. Nya köp får aldrig rabatt:
- **Checkout** skickar aldrig `discounts` eller kupong, sätter inte `allow_promotion_codes` och reserverar inget.
  `STRIPE_INTRO_COUPON` läses inte längre och bör tas bort i Vercel (Preview och Production).
- **En öppen Checkout-session** från tiden med erbjudandet (metadata `introOffer=1`) återanvänds aldrig, utan avslutas
  och ersätts av en session till ordinarie pris.
- **En köpruta som fortfarande visar introduktionspriset** (`expectIntro: true`) får 409 `price_changed` med ordinarie pris.
- **Planbyten** fungerar som vanligt; spärren under rabattperioden är borttagen. `/api/billing/status` svarar alltid
  `introOffer: { active: false, eligible: false }`.
- **Kvar för historiska köp:** tabellen `intro_offer_claims`, export och kontoradering (`lib/account.ts`) och
  webhookens registrering av köp med `introOffer=1` (`redeemIntroOffer`, inklusive granskningsärendet
  `intro_offer_conflict`). Abonnemang som tecknades med rabatt behåller den i Stripe till rabattperiodens slut.
- **Stripe:** radera inga kuponger. Kontrollera att kampanjkoder är avstängda i kundportalen och att portalens
  inloggningslänk är avstängd (Sandbox och Live).

## Juridiska och tekniska beslut före lansering

- **[KRÄVER BESLUT] Ångerrätt:**
  - om och när ångerrätten upphör eller ger rätt till ersättning för använda krediter
  - om kunden ska kunna välja att tjänsten *inte* startar direkt (i dag krävs samtycket)
  - hur ångerfunktionen (EU 2023/2673) ska se ut
  
  Texten i köprutan påstår inte att ångerrätten försvinner.
- **[KRÄVER BESLUT] Återbetalning:** pro rata, vid uppsägning, ånger eller fel. Återbetalningar och tvister registreras men hanteras manuellt.
- **[KRÄVER BESLUT]** Ska krediter dras in vid återbetalning eller tvist?
- **[KRÄVER BESLUT]** Kvitton och fakturor via Stripe, samt lagring av räkenskapsinformation enligt bokföringslagen när ett konto raderas.
- **[BEHÖVER UPPDATERAS]**
  - Abonnemangsvillkoren (avsnittet "Tillgänglighet", betalsätt, debiteringsdag, momsbehandling, ångerrätt).
  - Integritetspolicyn: Stripe som mottagare, kundtyp och samtycke i `billing_consents`, granskningsposter.
- **Teknik:**
  - Inaktiva Stripe-kunder städas inte.
  - Kassan (`checkout:`) har rate limiting men inget eget kostnadstak.
  - Webhookens svarstid beror på databasen.
  - Plan-`enabled` i `lib/plans.ts` är fortsatt `false`. Köpbarheten styrs av att Stripe är konfigurerat.

## Kontroll 28 oktober 2026 (testpriser i .env.local)

- `STRIPE_PRICE_PRO` och `STRIPE_PRICE_PREMIUM` pekar på aktiva, månadsvisa SEK-priser på 899 respektive 1 499 kr i testläge, och de är olika.
- Båda har `tax_behavior: inclusive`, alltså 899 kr **inklusive** moms. Zoltra visar 899 kr exklusive moms (1 123,75 kr inklusive). **Kassan nekar därför köp (503)** tills priserna stämmer.
- Kassan godkänner ett pris om det är antingen:
  - 1 123,75 / 1 873,75 kr *inclusive*, eller
  - 899 / 1 499 kr *exclusive* med Stripe Tax (`STRIPE_AUTOMATIC_TAX=1`).
- Momsbehandlingen på ett befintligt Stripe-pris kan inte ändras. Skapa nya priser och byt id i `.env.local`.
- En uppgradering i kundportalen ger högre krediter först när mellanskillnaden är betald (`paid_plan_id` från `invoice.paid`). En nedgradering gäller direkt.

## Felsökning 28 oktober 2026

- **Orsak till "Betalplanerna går inte att teckna just nu":** priskontrollen i kassan utgick från att 899 kr var exklusive moms och krävde 1 123,75 kr inklusive moms. Stripe-priset 899 kr inklusive moms nekades därför (svar 503). Kontrollen följer nu den officiella definitionen.
- **Kassan:**
  - lås per konto i 30 sekunder och idempotensnyckel per minut, som skydd mot dubbla klick
  - tydligare felmeddelanden
  - loggning utan hemligheter (`logStripeError`)
- **Webhook:** livehändelser avvisas utanför produktion med `ZOLTRA_STRIPE_LIVE=1`.
- **Kundportalen** saknar konfiguration i testkontot (0 konfigurationer). Den måste sparas i Dashboard innan "Hantera abonnemang" fungerar.

## Prisbyte (28 oktober 2026)

`STRIPE_PRICE_PRO` och `STRIPE_PRICE_PREMIUM` kan vara kommaseparerade listor. Det första id:t används för nya köp, och alla känns igen i webhooks, så att befintliga abonnemang på ett äldre pris fortsätter att fungera. Ett Stripe-abonnemang utan igenkänd betald plan ger Free.
