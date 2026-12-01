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

Officiella priser (beslut 28 oktober 2026): **Pro 899 kr/mån och Premium 1 499 kr/mån inklusive 25 % moms**, alltså 719,20 kr och 1 199,20 kr exklusive moms.

- Den gemensamma definitionen är `lib/plans.ts` (pris inklusive moms) tillsammans med `lib/pricing.ts` (`priceExclVat`, `vatIncluded`). Momsen läggs aldrig på igen.
- Stripe-priserna i testkontot är 89 900 och 149 900 öre, SEK, månadsvis, `tax_behavior: inclusive`. De är korrekta och används som de är.
- Kassan kontrollerar priset före varje Checkout. Godkänt är inklusive moms med exakt samma belopp, eller 719,20 / 1 199,20 kr exklusive moms med Stripe Tax (`STRIPE_AUTOMATIC_TAX=1`).
- Checkout debiterar 899 / 1 499 kr utan extra skatt (kontrollerat i testsessioner: `amount_tax` 0). **Momsen specificeras däremot inte på Stripes kvitton och fakturor**, eftersom testkontot saknar momsregistrering i Stripe Tax och skattesatser. [KRÄVER BESLUT]
  - Är bolaget momsregistrerat? Om ja: lägg till registreringen för Sverige i Stripe Tax och sätt `STRIPE_AUTOMATIC_TAX=1`. Priset förblir 899 kr inklusive moms och momsen specificeras.
  - Hur hanteras företagskunder i andra EU-länder (omvänd skattskyldighet)?
  - Om bolaget inte är momsregistrerat ska prisvisningen inte nämna moms.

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

## Introduktionserbjudande (20 % de två första månaderna)

Erbjudandet är avstängt tills `STRIPE_INTRO_COUPON` är satt. Utan variabeln visas inget introduktionspris och Checkout skapas utan rabatt.

**Hur det fungerar**
- **Visning:** prissidan, FAQ och köprutan visar introduktionspriset (719,20 / 1 199,20 kr/mån) bara när kupongen är konfigurerad, och bara för konton som är behöriga. Abonnemangssidan visar när rabatten upphör och vilket ordinarie pris som följer.
- **Behörighet** (`lib/billing/introOffer.ts`):
  - kontot har aldrig haft en betald period (`paid_plan_id` och `paid_through` saknas);
  - e-postadressens hash (samma HMAC som gratiskrediterna) finns inte i `intro_offer_claims` för ett annat konto, och har inte redan utnyttjats.
- **Före Checkout:** kupongen hämtas och kontrolleras: giltig, 20 %, `duration: repeating`, exakt 2 månader och inte begränsad till vissa produkter. Avviker den, eller kan den inte hämtas, startas **ingen** Checkout för behöriga konton (503). Konton som inte är behöriga påverkas inte.
- **Reservation:** när en rabatterad Checkout skapas reserveras adressen för kontot, så att ett annat konto med samma adress inte kan få rabatten samtidigt.
- **Rabatten** läggs på av servern med `discounts` i Checkout. Kunden kan inte ange egna rabattkoder (`allow_promotion_codes` används inte).
- **Utnyttjad:** webhooken för `checkout.session.completed` med Zoltras metadata `introOffer=1` sätter `redeemed_at` till händelsens tidpunkt. Den skrivs aldrig över, så dubbla, försenade eller synkroniserade händelser ger ingen ny rabattperiod. Har adressen redan utnyttjat erbjudandet via ett annat konto sparas ett ärende i `billing_reviews` (`intro_offer_conflict`) för manuell åtgärd.
- **Kontoradering:** en utnyttjad rad sparas med `user_id = 'raderat-konto'`. En reservation som inte ledde till ett köp tas bort.
- **Planbyte:** rabatten ligger på abonnemanget i Stripe och följer med vid byte Pro → Premium under återstående tid. Zoltras bytesflöde (`subscription_update_confirm`) skickar inga rabatter, så den varken förlängs eller startar om.
- **Krediter:** påverkas inte. Krediter och sökgränser följer planen som tidigare.
- **Kampanjens slut** (`INTRO_OFFER_ENDS_AT` i `lib/pricing.ts`): nya kunder kan få erbjudandet till och med 28 februari 2027. Gränsen är 1 mars 2027 kl. 00.00 svensk tid (`2027-02-28T23:00:00Z`) och styrs av Zoltra, inte av kupongens `redeem_by`. En ogiltig kupong skulle annars stoppa Checkout för alla nya kunder.
  - **Sista dygnet:** en rabatterad session får `expires_at` = kampanjens slut och kan inte slutföras efter den.
  - **Sista 32 minuterna:** Stripe kräver minst 30 minuter, och två minuter är marginal. Under den tiden visas inte erbjudandet längre och Checkout skapas med ordinarie pris.
  - **Efter gränsen:** inget erbjudande visas och vanlig Checkout skapas utan att kupongen hämtas.
  - **Befintliga kunder** behåller rabatten i Stripe till sitt slutdatum.
  - **Köprutan skickar vilket pris den visade** (`expectIntro`). Om priset har ändrats svarar servern 409 (`price_changed`) och köprutan visar det nya priset innan kunden kan fortsätta.

**Inställningar i Stripe Sandbox (manuellt, inte gjort)**
1. Skapa en kupong: Percent off 20 %, Duration *Multiple months* = 2, ingen produktbegränsning, valuta behövs inte. Sätt **inte** `redeem_by` till kampanjens slut. Ange i så fall en tidpunkt minst två dagar senare, som extra säkring. Ge den ett tydligt namn, till exempel "Introduktionspris 20 % i 2 månader", eftersom namnet visas i Checkout och på fakturor.
2. Sätt kupongens id i `STRIPE_INTRO_COUPON` för Preview (Sandbox). Sätt den **inte** i Production förrän erbjudandet är godkänt för riktiga kunder.
3. **Kundportalen:** stäng av att kunder själva anger kampanjkoder. Låt planbyte ske via Zoltras flöde.
4. Kontrollera i Sandbox:
   - Checkout visar rabatten och ordinarie pris efter två månader.
   - Den första fakturan är 719,20 kr. En uppgradering behåller rabattens slutdatum.
   - Ett andra köp med samma adress (efter uppsägning eller ny registrering) får ordinarie pris.
   - Använd Stripes test clocks för att se att den tredje fakturan har ordinarie pris.

**Kampanjgräns på 50 kunder (inte implementerad – kräver separat beslut)**
- **I Stripe:** sätt `max_redemptions = 50` på kupongen. Stripe nekar då fler inlösningar, men först när kunden försöker betala. Kupongkontrollen bör därför också kräva att `times_redeemed < max_redemptions`.
- **I Zoltra:** räkna utnyttjade och aktiva reservationer i `intro_offer_claims` inom samma transaktion som reservationen, med ett transaktionslås (`pg_advisory_xact_lock`) så att två samtidiga köp inte kan passera gränsen.
  - Gamla reservationer utan köp bör räknas bort efter en tid, till exempel när Checkout-sessionen har gått ut (24 timmar). Annars kan övergivna betalningar blockera erbjudandet.
- **När gränsen är nådd:** prissidan och köprutan visar ordinarie pris, och Checkout skapas utan rabatt. Ett köp som redan har startats med rabatt ska få behålla den.
- **Tester:** gränsen exakt vid 50, samtidiga reservationer, utgångna reservationer och att visningen ändras.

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
