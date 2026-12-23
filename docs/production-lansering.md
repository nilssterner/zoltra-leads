# Zoltra – Production-lansering (GDPR etapp 2, SCB, migreringar)

**Status:** förberett i koden, inte aktiverat. Production (`main`) byggs inte förrän `lib/launch-gate.json` ändras.
Ingen hemlighet står i koden eller här.

## Spärrar i koden

| Spärr | Var | Släpper när |
|---|---|---|
| Lanseringsbrytare | `lib/launch-gate.json` (`productionEnabled`) | separat, granskad commit sätter `true` |
| Byggkontroll | `tests/suppression-preview.check.ts` | Production: rätt gren (`main`), brytaren på, eget lager, fastställda nyckelfingeravtryck, rätt Neon-identitet och verify synkroniserad |
| `next.config.js` | stoppar `next build` på Vercel | Preview `stripe-preview`, eller Production `main` med brytaren på |
| Spärrkontroll vid körning | `environmentMismatch` i `lib/leads/suppression.ts` | miljöns egen identitet och eget lager; Production bara med brytaren på |
| SCB-omkontroll | `/api/cron/scb-recheck` | `productionEnabled` **och** `scbRecheckInProduction` |
| Företagskälla | `activeLeadSource` i `lib/leads/sources.ts` | Production godtar bara `ZOLTRA_LEAD_SOURCE=scb` |

Miljöerna (identitet, lager, fingeravtryck) står i `lib/leads/suppressionTargets.ts`. Preview godtar aldrig
Production-lagret eller Production-endpointen, och Production godtar aldrig Preview-lagret eller Preview-nyckeln.

## Migreringar

`docs/production-migrations.sql` (genereras med `npm run db:production-sql`, testas i
`tests/production-migrations.test.ts`) innehåller de 9 migreringar som saknas i Production, i ordning:
17 `lead-search-history` (specialfall: tabellen finns utan registrering – kolumnerna kontrolleras före registrering),
18 `intro-offer`, 19 `contact-suppression`, 20 `lead-details`, 21 `lead-follow-up`, 22 `suppression-state`,
23 `suppression-audit`, 24 `suppression-test-drill`, 25 `scb-workplace-check`.
Varje block är en transaktion som kontrollerar serverns Neon-identitet (`br-bitter-cake-b91gx9ub`), att föregående
migrering är registrerad och att blocket inte redan körts. Inga destruktiva operationer; användare och
mejlhistorik ändras inte.

## Ordning

1. Neon: skapa en backupgren av Production. Kontrollera regionen (SCB-villkoren: EU/EES).
2. Kör blocken i `docs/production-migrations.sql` ett i taget i Neon SQL Editor (Production-grenen vald).
3. Vercel Blob: skapa ett privat lager kopplat **endast** till Production. Sätt i Production: `BLOB_STORE_ID`,
   en egen `ZOLTRA_SUPPRESSION_KEY` (minst 32 tecken, skild från Preview), `ZOLTRA_LEAD_SOURCE=scb`, `SCB_API_KEY`,
   `CRON_SECRET`, `ZOLTRA_SUPPRESSION_ADMIN=1`, `ZOLTRA_ADMIN_USER_IDS` (id ur Production-databasen),
   `ANTHROPIC_API_KEY`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`. Funktionsregion i EU (`arn1` eller `fra1`).
4. Kod (commit på `stripe-preview`): `blobStoreId` för Production och `keyIdPrefix` för Preview (de 8 tecken som
   Preview-byggets logg visar som "Nyckelns fingeravtryck") i `lib/leads/suppressionTargets.ts`.
5. Pull request `stripe-preview` → `main` med `productionEnabled: true`. Första Production-bygget stoppas med
   `key_unpinned` och visar Production-nyckelns fingeravtryck i loggen. Fastställ det i `keyIdPrefix` för Production.
6. Commit med `INIT_ONCE = 'production'`: bygget kör init från tomt läge och avbryts. Direkt därefter
   `INIT_ONCE = null`: bygget ska visa `Bygget tillåts: Production main, verify ok`.
7. Röktest i Production: adminrouten `verify`, sökning, kontaktuppslag, sparade leads.
8. SCB-omkontrollen: `scbRecheckInProduction: true` i en separat commit; kör den en gång manuellt med `CRON_SECRET`.

Vid fel: ett stoppat bygge driftsätter inget. Migreringsblocken rullar tillbaka sig själva. Kod återställs med
`git revert`; databasen från backupgrenen.

## Lanseringsplan och checklista (utgångspunkt 7aaf5ef, 2026-12-22)

Ersätter tidigare listor under "Kvar att besluta". **[BLOCKERAR]** = måste vara klart före öppen lansering.
Juridiska frågor i detalj: `docs/legal-review-2026.md` (avsnitt 3 och 7). Drift och larm: `docs/drift-och-overvakning.md`.

### A. Kan implementeras nu
- [ ] A1. Uppdatera skripten för lokala Stripe-tester (`run-rk-dev.js` m.fl., utanför repot) mot Sandboxen
      "Zoltra lokal" – kräver B5.
- [x] A2. `app/global-error.tsx`: allmän svensk felsida vid oväntade renderingsfel med Försök igen och Till
      startsidan, tillgänglig och utan tekniska detaljer (test i `tests/launch-fixes.test.ts`).
- [x] A3. Pipeline: synlig knapp "Detaljer / anteckningar" per lead (minst 44 px, fokusring, namngiven för
      skärmläsare), markeringen "Anteckning" när ett lead har anteckningar och fokus tillbaka till knappen när
      detaljvyn stängs. Anteckningar, uppföljning och status fungerar som tidigare (test i `tests/launch-fixes.test.ts`).
      CSV-export av Pipeline är inte implementerad (kräver SCB:s villkor, C2).

### B. Kräver ditt beslut
- [ ] B1. Pusha stripe-preview (0b2969e, 7aaf5ef) och granska Preview-deployen. **[BLOCKERAR]**
- [ ] B2. Vercel Deployment Protection: Production till *Standard Protection* (se drift-dokumentet). **[BLOCKERAR]**
- [ ] B3. Larm i Vercel (logghändelser, uteblivna `cron_run`, 5xx) och Stripes webhooklarm. **[BLOCKERAR]**
- [ ] B4. Verifiera Production-variabler (bara namn/prefix): `ZOLTRA_LEAD_SOURCE=scb`, inga testnycklar,
      `ZOLTRA_STRIPE_LIVE` avstängt tills piloten, `CRON_SECRET`, Resend, `ZOLTRA_ADMIN_USER_IDS`. **[BLOCKERAR]**
- [ ] B5. Skapa Sandboxen "Zoltra lokal" (priser, moms, portal, begränsad nyckel).
- [ ] B6. Google Places-data i Production (1 mejlgenerering): rensa eller behåll.
- [ ] B7. Skrivskyddat räkneanrop av `intro_offer_claims` i Production (avgör integritetstexten, C3).
- [ ] B8. Stripe Live: begränsad `rk_live_`-nyckel, live-webhook, portalinställningar, pilotlista. **[BLOCKERAR betalningar]**
- [ ] B9. Skarp CSP i Production efter granskningen i D2.
- [ ] B10. Merge till `main` och Production-deploy efter D1–D2.

### C. Kräver jurist eller extern part
- [ ] C1. Juristfrågorna A1–A8: rättslig grund och lagringstider, biträdesavtal och tredjelandsöverföring, ångerrätt,
      återbetalning och tvist, kontaktpersoner och marknadsföringsregler, företagets adress. **[BLOCKERAR]**
- [ ] C2. SCB: skriftligt tillstånd för visning, lagring, export, kommersiell SaaS och nyckelanvändning. **[BLOCKERAR]**
- [ ] C3. Ny version av integritetspolicyn (introduktionserbjudandet, beslut från C1). **[BLOCKERAR]**
- [ ] C4. B1–B3 och C1 i juristunderlaget: Stripe-id efter radering, godkännande av policy, villkorsändringar, export.
- [ ] C5. Om radering får vänta tills ett uppsagt abonnemang har avslutats, och rutin för `unlinked`-ärenden.
- [ ] C6. Efter C1: migrering 29 med lagringstider och rensning (granskningsärenden, auditlogg). **[BLOCKERAR om C1 kräver]**
- [ ] C7. Efter C1–C4: nya versioner och hashar, borttagning av `LEGAL_DRAFT` och `JURIST`-kommentarer. **[BLOCKERAR]**

### D. Sluttest och lansering
- [ ] D1. Manuella tester i Preview på mobil och dator (listan under "Korrigeringar 2026-12-22" och hela flödet:
      registrering, sökning, mejlförslag, sparade leads, export, radering, `/admin/granskning`). **[BLOCKERAR]**
- [ ] D2. Granskning av CSP Report-Only i Preview (sida för sida). **[BLOCKERAR B9]**
- [ ] D3. Stripe del C i "Zoltra lokal": köp, planbyte, uppsägning, återbetalning, tvist. **[BLOCKERAR B8]**
- [ ] D4. Efter B2 och B10: HEAD-kontroll av domänerna, cron-körningar och webhook-svar 200 i Production.
- [ ] D5. Pilotköp i Live med en tillåten användare, återbetalning och uppsägning. **[BLOCKERAR betalningar]**

### Manuell testchecklista för Preview (D1, D2)

Förutsättning: B1 (Preview-deploy av stripe-preview). Preview sätter `Content-Security-Policy-Report-Only`
(`VERCEL_ENV=preview`); Production och lokala byggen får ingen CSP (tester i `tests/security-headers.test.ts`).
1. **Headers:** kontrollera i nätverksfliken att Preview har `Content-Security-Policy-Report-Only` men ingen skarp
   `Content-Security-Policy`, samt `X-Frame-Options: DENY` och `nosniff`.
2. **Mobil (cirka 360 px) och dator:** startsidan och sidhuvudet, registrering, bekräftelse, inloggning, glömt
   lösenord, sökning med resultat och kontaktuppgifter, mejlförslag, sparade leads och pipeline, sökhistorik,
   Mitt konto (export, radering avbruten), `/abonnemang`, prissidan och köprutan, juridiska sidor, `/admin/granskning`.
   Ingen horisontell scroll, dialoger går att skrolla, knappar fungerar med tangentbord (Tab, Enter, Esc).
3. **Felvägar:** `/testmejl` ger 404; utskicksfliken visar bara Sparade leads och Statistik.
   **Pipeline (mobil: kort under 640 px, dator: tabell):** öppna och stäng "Detaljer / anteckningar" med mus och tangentbord, spara en anteckning och se
   markeringen "Anteckning" i listan; kontrollera raderna på mobil (horisontell scroll bara i tabellen).
4. **CSP:** konsolen öppen med "Preserve log" på varje sida ovan; notera varje Report-Only-rapport. Vercels
   verktygsfält (`vercel.live`) är förväntat. Övriga rapporter utreds innan B9.

### Resultat av manuella Preview-tester (2026-12-23, utförda av ägaren)

Godkänt:
- Startsida, registrering och inloggning.
- Prissida och juridiska sidor på mobil.
- SCB-sökning: 20 resultat och korrekt kreditavdrag.
- AI-mejl: generering, redigering och kopiering.
- Sökhistorik: öppnas utan nytt kreditavdrag.
- Pipeline: ändring av status och anteckningar.
- CSP (Report-Only): bara förväntade varningar i Preview från `vercel.live`, samt att `report-to` saknas
  (policyn har avsiktligt ingen rapportadress).

Kvarstår (D1 och D2 är inte klara):
- Pipeline på mobil med den nya kortvyn (efter nästa Preview-deploy): kort i stället för tabell under 640 px,
  Detaljer / anteckningar, status, Ta bort och ingen horisontell skrollning.
- Glömt lösenord, bekräftelselänk och utloggning; Mitt konto (export och radering – med och utan abonnemang).
- Sparade leads från sökresultat, uppföljningsdatum och filter i Pipeline; statistik.
- `/abonnemang`: felrutan vid tillfälligt fel, och köpruta och Stripe Checkout (betalningstester är pausade).
- `/admin/granskning` (kräver administratörskonto).
- `/testmejl` ger 404 och utskicksfliken visar bara Sparade leads och Statistik.
- Tangentbordsnavigation (Tab, Enter, Esc i dialoger) och skärmläsare på de viktigaste flödena.
- CSP på återstående sidor: konto, admin, abonnemang, köpflödet och felsidan.

### Beroenden och arbetsordning
1. **Parallellt direkt:** C1–C5 till juristen och SCB · B1 → D1, D2 · B5 → A1 → D3 · A2.
2. **Driftpaketet:** B4, B3 och B2 tillsammans, följt av B10 och D4 (gratisversionen kan lanseras utan betalningar).
3. **Juridikpaketet:** C1 → C3, C6 och C7 i en ändring, med tester.
4. **Betalningspaketet:** D3 → B8 → D5, därefter öppnas betalplanerna (`ZOLTRA_STRIPE_LIVE=1` och pilotlistan).

## Korrigeringar 2026-12-22 (kontoradering, abonnemangssidan, administration)

- **Kontoradering** (`app/api/account/delete/route.ts`, `subscriptionBlocksDeletion` i `lib/account.ts`): spärras för
  alla Stripe-statusar utom `canceled` och `incomplete_expired` – även `incomplete`, `past_due`, `unpaid`, `paused`
  och uppsagda abonnemang som inte har avslutats. Kan abonnemanget inte kontrolleras (databasfel) svarar routen 503
  och inget raderas.
- **Händelser för raderade konton**: tillämpas aldrig. Webhooken svarar 500 (Stripe försöker igen) och efter en
  timme registreras händelsen som granskningsärende `unlinked` (oförändrad logik, nu med regressionstest).
- **Abonnemangssidan**: `/api/billing/status` svarar 503 med `unavailable` vid serverfel; sidan visar "tillfälligt
  fel" med Försök igen i stället för att be användaren logga in.
- **`intro_offer_conflict`** kräver uppmärksamhet: kan kvitteras (auditlogg) men inte avvisas, och spärrar inget.
- **`/testmejl`** ger 404 i alla byggen (Production och Preview); testinkorgen finns kvar i `next dev`.
- **E-postfunktionerna** visas inte: utskicksfliken visar bara sparade leads och statistik medan
  `MAIL_INTEGRATIONS_ENABLED` (`lib/featureFlags.ts`) är `false`.

**Kvarstående beslut:** om radering får vänta tills ett uppsagt abonnemang har avslutats (upp till en betalperiod),
och rutin för `unlinked`-ärenden efter raderade konton (återbetalning eller kvittering). Se även
`docs/legal-review-2026.md`, avsnitt 7.

**Manuella tester som återstår** (Preview, mobil och dator):
1. Radering med aktivt, uppsagt och avslutat abonnemang: rätt meddelande, och radering först när det är avslutat.
2. Abonnemangssidan vid tillfälligt fel: felrutan och Försök igen.
3. `/admin/granskning`: ett `intro_offer_conflict`-ärende visar bara Kvittera.
4. `/testmejl` ger 404 i Preview.
5. Utskicksfliken för Pro och Premium visar bara Sparade leads och Statistik.
