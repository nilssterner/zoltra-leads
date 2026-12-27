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

> **Kort version med bara återstående uppgifter:** `docs/lanseringschecklista.md` (2026-12-27). Juristöverlämning:
> `docs/juristoverlamning.md`.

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
- [x] A4. Driftavisering via Resend (`lib/opsAlert.ts`) till administratören (`ADMIN_EMAIL` i
      `lib/billing/reviewNotify.ts`) när billing-sync eller ett av dess delsteg misslyckas, när scb-recheck har
      misslyckade eller för gamla kontroller eller inte kan köras, och vid fel eller saknad konfiguration i
      Stripe-webhooken. Bara Production skickar; högst ett mejl per jobb, kategori och dygn även mellan instanser (Resends
      idempotensnyckel); påverkar aldrig jobbets svar; misslyckat
      utskick loggas som `ops_alert`. Testat med mockad Resend (`tests/stripe.test.ts`). Uteblivna körningar
      upptäcks fortfarande bara med larm i Vercel Pro (B11) eller manuell kontroll.

### B. Kräver ditt beslut
- [x] B1. stripe-preview pushad (senast 1045a61, 2026-12-23) och granskad manuellt i Preview av ägaren (se
      resultaten nedan). Att deployen av 1045a61 lyckades är inte verifierat härifrån (ingen Vercel/GitHub CLI).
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
- [ ] B11. Vercel-plan: Hobby får enligt Vercels villkor bara användas för personligt, icke-kommersiellt bruk.
      En betald SaaS kräver Pro. Pro ger också larm (Observability Plus) och 1 dygns loggar i stället för 1 timme.
      **[BLOCKERAR]** (beslut och kostnad hos dig; verifiera aktuell plan i Vercel)

### C. Kräver jurist eller extern part
- [ ] C1. Juristfrågorna A1–A8: rättslig grund och lagringstider, biträdesavtal och tredjelandsöverföring, ångerrätt,
      återbetalning och tvist, kontaktpersoner och marknadsföringsregler, företagets adress. **[BLOCKERAR]**
- [ ] C2. SCB: skriftligt tillstånd för visning, lagring, export, kommersiell SaaS och nyckelanvändning. **[BLOCKERAR]**
      Mejlutkast: `docs/scb-forfragan.md`. Samlat juristunderlag: `docs/legal-review-2026.md`, avsnitt 8.
      **2026-12-27 (uppgift från ägaren, ej skriftligt verifierat):** kommersiell användning och lagring i högst 30 dagar
      godkänd. Export och vidareförmedling ej besvarade. Följd: sparade leads, mejlhistorik och spärrkontroller sparar
      SCB-uppgifter längre än 30 dagar – se `docs/legal-review-2026.md`, avsnitt 9. **[BLOCKERAR tills åtgärdat]**
      Teknisk plan: avsnitt 10 (migrering 29, rensning i cron, tester). `ZOLTRA_SEARCH_HISTORY_UNVERIFIED` är enligt
      ägaren borttagen från Production: sökhistoriken sparas inte där efter nästa deploy.
- [ ] C9. Reservkörning och larm via GitHub Actions: **arbetsflödet finns** (`.github/workflows/scb-retention-backup.yml`).
      Kvar: hemligheten `CRON_SECRET` och variablerna `ZOLTRA_PRODUCTION_URL` och `ZOLTRA_BACKUP_CRON_ENABLED=true` i
      GitHub efter B2 och merge till `main`, och en manuell provkörning (se `docs/drift-och-overvakning.md`).
- [x] C10. Gamla Neon-backupgrenar med SCB-uppgifter är raderade (uppgift från ägaren, 2026-12-27). Nya backupgrenar
      raderas inom 24 timmar efter verifiering.
- [ ] C8. (2026-12-27: migrering 29 verifierad i Preview **och Production**; Production-variabler åtgärdade enligt
      ägaren: `STRIPE_SECRET_KEY` borttagen, `ZOLTRA_LEAD_SOURCE=scb`, `ZOLTRA_SEARCH_HISTORY_UNVERIFIED` borttagen.
      Kvar: deploy av koden.) SCB-lagring högst 30 dagar: **implementerad lokalt** (migrering 29, rensning efter 28 dagar i båda cron-jobben,
      SCB-export av, tester – se `docs/legal-review-2026.md`, avsnitt 10.1). Kvar: commit och Preview-test, köra
      migrering 29 i Neon Preview och sedan Production **före** deployen av koden (koden skriver de nya kolumnerna),
      granska de tre äldre backup-grenarna i Neon (kan innehålla SCB-uppgifter äldre än 30 dagar), och informera
      befintliga användare om att sparade SCB-leads äldre än 28 dagar rensas vid första körningen. **[BLOCKERAR]**
      **2026-12-27:** migrering 29 körd i Neon Preview (verifierad), kod `4caaf62` i Preview godkänd av ägaren.
      Kompletterat lokalt: mejlhistoriken exporteras utan SCB-mottagare, och försenad rensning tas igen vid vanliga
      anrop (skydd mot uteblivna cron-körningar). **Backupgrenar** med SCB-uppgifter ska raderas inom 24 timmar efter
      verifierad migrering – gränsen gäller uppgifternas ursprungliga ålder (avsnitt 10.2).
- [ ] C3. Ny version av integritetspolicyn (introduktionserbjudandet, beslut från C1). **[BLOCKERAR]**
- [ ] C4. B1–B3 och C1 i juristunderlaget: Stripe-id efter radering, godkännande av policy, villkorsändringar, export.
- [ ] C5. Om radering får vänta tills ett uppsagt abonnemang har avslutats, och rutin för `unlinked`-ärenden.
- [ ] C6. Efter C1: migrering 30 med lagringstider och rensning (granskningsärenden, auditlogg). **[BLOCKERAR om C1 kräver]**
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
- Pipeline på mobil: kortvyn under 640 px (verifierad efter deploy av daa735c).
- CSP (Report-Only): bara förväntade varningar i Preview från `vercel.live`, samt att `report-to` saknas
  (policyn har avsiktligt ingen rapportadress).

Kvarstår (D1 och D2 är inte klara):
- Glömt lösenord, bekräftelselänk och utloggning; Mitt konto (export och radering – med och utan abonnemang).
- Sparade leads från sökresultat, uppföljningsdatum och filter i Pipeline; statistik.
- `/abonnemang`: felrutan vid tillfälligt fel, och köpruta och Stripe Checkout (betalningstester är pausade).
- `/admin/granskning` (kräver administratörskonto).
- `/testmejl` ger 404 och utskicksfliken visar bara Sparade leads och Statistik.
- Tangentbordsnavigation (Tab, Enter, Esc i dialoger) och skärmläsare på de viktigaste flödena.
- CSP på återstående sidor: konto, admin, abonnemang, köpflödet och felsidan.

### Drift och Production: kontrollerat läge och åtgärdsplan (2026-12-23)

**Kontrollerat i repot (fakta):**
- Cron (`vercel.json`): `/api/cron/billing-sync` 03.30 UTC och `/api/cron/scb-recheck` 04.15 UTC, båda kräver
  `CRON_SECRET`. Vercel Cron körs bara mot Production; i Preview anropas de manuellt.
- Bygget på Vercel stoppas utom för Preview av stripe-preview och Production av `main` med aktiverad
  `lib/launch-gate.json` (`next.config.js`), och kräver `verify ok` mot miljöns Neon-gren och Blob-lager.
- Deployment Protection omfattar Production (kontroll 2026-12-22, se drift-dokumentet). Ingen ny kontroll gjord.
- Vercel-inställningar och värden kan inte läsas härifrån (ingen Vercel CLI). Allt nedan under "Vercel" kontrolleras manuellt.

**Miljövariabler som koden läser (bara namn; status kontrolleras i Vercel per miljö):**
- Krävs i Production: `DATABASE_URL`, `DATABASE_CA_CERT` (om TLS-certifikat används), `BETTER_AUTH_SECRET`,
  `BETTER_AUTH_URL`, `NEXT_PUBLIC_BASE_URL`, `CRON_SECRET`, `ZOLTRA_EMAIL_HASH_KEY`, `ZOLTRA_LEAD_SOURCE` (= `scb`),
  `SCB_API_KEY`, `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `AUTH_EMAIL_FROM`, `BLOB_READ_WRITE_TOKEN`, `BLOB_STORE_ID`,
  `ZOLTRA_SUPPRESSION_KEY`, `ZOLTRA_ADMIN_USER_IDS`, `ZOLTRA_SUPPRESSION_ADMIN`.
- Stripe (först vid betalningspiloten): `STRIPE_SECRET_KEY` (`rk_live_`), `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`,
  `STRIPE_PRICE_PREMIUM`, `STRIPE_TAX_RATE_SE`, `ZOLTRA_STRIPE_LIVE`, `ZOLTRA_STRIPE_LIVE_ALLOWLIST`.
- Ska **saknas** i Production: `STRIPE_AUTOMATIC_TAX`, `STRIPE_INTRO_COUPON`, `ZOLTRA_LIVE_TEST`, `ZOLTRA_MOCK_EXTERNAL`,
  `ZOLTRA_SCB_MOCK`, `ZOLTRA_SEARCH_HISTORY_UNVERIFIED` (om inte uttryckligen beslutat), testnycklar (`sk_test_`/`rk_test_`).
- Används inte vid lansering (e-postintegrationerna avstängda): `GOOGLE_CLIENT_*`, `MICROSOFT_CLIENT_*`, `GOOGLE_PLACES_API_KEY`.

**Stripe-webhookens åtkomstkrav:** `POST https://zoltraleads.se/api/stripe/webhook` måste nås utan Vercel-inloggning
(kräver B2) och signeras med `STRIPE_WEBHOOK_SECRET` från live-destinationen. Händelser: de 12 i `docs/stripe.md`.

**Vercel Hobby, begränsningar (Vercels dokumentation, 2026-12-23):**
- Cron: högst en körning per dygn och jobb, och körningen kan ske när som helst under den angivna timmen.
  Zoltras två dagliga jobb ryms; larmgränsen för uteblivna körningar ska vara minst 26 timmar.
- Runtime-loggar sparas bara 1 timme (Pro: 1 dygn). Larm som bygger på loggarna fungerar inte i efterhand.
- Larm (Observability Plus, inklusive anomalilarm för fel) finns bara i Pro och Enterprise.
- Vercel anger Cron Jobs som äldre funktion som ersätts av Vercel Schedules; befintliga jobb fortsätter fungera.
- Villkor: Hobby är för personligt, icke-kommersiellt bruk (se B11).

**Larm som återstår (inget är uppsatt):**
1. Fel i webhooken (`stripe_webhook` med `error`, `not_configured`, `mode_rejected`) – kritiskt, direkt.
2. `cron_run` med `"ok":false`, och ingen `cron_run` för `billing-sync` på 26 timmar – hög.
3. `server_error` som ökar, och alla fel i `/api/billing/*` och `/api/account/*` – hög.
4. 5xx över 2 % under 5 minuter – hög.
5. Stripe Live: e-postlarm för misslyckade webhookleveranser – hög, vid betalningspiloten.
6. `cron_step`, `review_notifications`, `retry_later` > 1 timme för samma händelse – medel.

**Enklaste säkra lösning:** Vercel Pro (B11) med Observability Plus: anomalilarm för fel per route (täcker 1, 3, 4)
och larm på loggfrågor för 1, 2 och 6. Stripes kostnadsfria e-postlarm för 5. Utan Pro: Stripes larm, daglig manuell
kontroll under Vercel → Cron Jobs, och A4 för misslyckade körningar.

**Verifierat i koden (2026-12-23):** testnycklar och testhändelser avvisas i Vercel Production
(`productionDeployment()`), mockläge och `ZOLTRA_LIVE_TEST`/`ZOLTRA_SCB_MOCK` gäller bara i `next dev` utan
`VERCEL`, och ingen logg skriver ut miljövariabler. `ZOLTRA_SEARCH_HISTORY_UNVERIFIED` slår på sökhistorik utan
skriftlig SCB-licens och ska bara sättas efter beslut (C2).

**Kan göras säkert nu (utan att öppna Production):**
- B4: kontrollera variablernas namn och prefix i Vercel för Preview och Production enligt listan ovan.
- Sätt upp larm 1–4 och 6 i Vercel (de utlöses först när trafik finns; ingen påverkan på Production).
- Kontrollera i Vercel → Cron Jobs att båda jobben är registrerade för Production.

**Måste vänta till lanseringen:**
- B2 (öppna Production), därefter D4: HEAD-kontroll, cron-körningar och webbplatsen utan inloggning.
- Larm 5, live-webhooken och Stripe-variablerna vid betalningspiloten (B8, D5).

### Kontroll 2026-12-27 (utgångspunkt 1045a61)

**Verifierat:**
- Typkontroll, 444 av 444 tester (högst två testfiler samtidigt) och production build utan nya varningar.
- Production (`zoltraleads.se`, `www`): 302 till Vercels inloggning – Deployment Protection är fortfarande på, som avsett
  före lansering. `strict-transport-security: max-age=63072000` och `x-frame-options: DENY` skickas.
- `origin/main` är fortfarande `dd46f0d`; inga av ändringarna sedan dess finns i Production.

**Inte verifierbart härifrån** (ingen Vercel CLI eller GitHub CLI, privat repo): Preview-deployens status och varningar,
miljövariablernas status i Preview och Production, och att Stripe Live är avstängt i Production. Koden avvisar testnycklar
och testhändelser i Production och kräver `ZOLTRA_STRIPE_LIVE=1` för live-nycklar; spärren finns redan i `dd46f0d`,
som Production kör. Själva miljövariablerna måste ändå kontrolleras i Vercel (B4).

**Uteblivna cron-körningar:** kan fortfarande passera obemärkt efter lansering tills larm i Vercel Pro (B11) är uppsatta.
Driftaviseringarna (A4) täcker bara körningar som startar och misslyckas.

### Kontrollerat i Vercel av ägaren (2026-12-27)

| Kontroll | Resultat | Status |
|---|---|---|
| Preview-deploy av `1045a61` | Ready | verifierad |
| Cron `billing-sync` | Active, 03:30 UTC | registrerad (lyckade körningar **inte** verifierade) |
| Cron `scb-recheck` | Active, 04:15 UTC | registrerad (lyckade körningar **inte** verifierade) |
| Vercel-plan | Hobby | **öppen: B11** |
| `ZOLTRA_STRIPE_LIVE` (Production) | saknas | verifierad – live-betalningar avstängda |
| `ZOLTRA_STRIPE_LIVE_ALLOWLIST` (Production) | finns | verifierad (används bara i liveläge) |
| `STRIPE_SECRET_KEY` (Production) | `sk_live_`, fullständig nyckel | **åtgärd före lansering, se nedan** |
| `ZOLTRA_LEAD_SOURCE` (Production) | finns, värdet ej verifierat | **kontrollera att värdet är `scb`** |
| `ZOLTRA_SEARCH_HISTORY_UNVERIFIED` (Production) | finns, värdet ej verifierat | **ta bort före lansering (förberett)** |
| Deployment Protection | på för Production | verifierad (avsett före lansering) |
| HSTS | `max-age=63072000` | verifierad 2026-12-22 och 2026-12-27 |

**Stripe Live kan inte aktiveras oavsiktligt (fakta, koden i `dd46f0d` som Production kör):** en `sk_live_`- eller
`rk_live_`-nyckel används bara om `NODE_ENV=production`, `VERCEL_ENV=production` och `ZOLTRA_STRIPE_LIVE=1`. Utan
`ZOLTRA_STRIPE_LIVE` räknas Stripe som okonfigurerat: betalplanerna döljs och köp, portal, webhook och synk svarar 503.
Testnycklar avvisas alltid i Production. I liveläge gäller dessutom pilotlistan (tom = ingen) och pris- och momskontrollen.

**Fynd: fullständig live-nyckel i Production.** Den används inte i dag, men ger full åtkomst till Stripe-kontot om
miljövariablerna läcker. Åtgärd (ingen kodändring behövs – `rk_live_` stöds sedan `dd46f0d`): skapa en begränsad
`rk_live_`-nyckel med behörigheterna i inventeringen, ersätt värdet, och rulla (rotera) den gamla `sk_live_`-nyckeln i
Stripe. Alternativt ta bort variabeln helt tills betalningspiloten (B8).

**Verifiera `ZOLTRA_LEAD_SOURCE` utan att exponera hemligheter:** värdet är inte hemligt. Läs det i Vercel → Settings →
Environment Variables (Production) och kontrollera att det är exakt `scb`. Efter Production-deploy bekräftar en sökning
det; ett ogiltigt värde ger loggraden `ZOLTRA_LEAD_SOURCE saknas eller är ogiltig` och sökningen avbryts utan kreditavdrag.

**Borttagning av `ZOLTRA_SEARCH_HISTORY_UNVERIFIED` (förberett, inte gjort):** tas bort i Vercel (Production) före
steg 3 nedan. Följd: sökhistoriken sparas inte för SCB-sökningar förrän SCB har svarat skriftligt och
`licenseStatus` ändrats till `bekräftad` (`lib/leads/sources.ts`); sökningar, sparade leads och kontaktuppslag fungerar
som vanligt. Behålls variabeln är det ett medvetet beslut att ta risken (C2).

### Säker Production-deploy – exakta steg

1. **Före (beslut och kontroller):** B11 Vercel Pro, C1–C3 och C7 klara (eller medvetet beslut att lansera gratisversionen
   med utkast), D1 och D2 klara.
2. **Vercel → Production → Environment Variables** (B4): `ZOLTRA_STRIPE_LIVE` och `STRIPE_AUTOMATIC_TAX` saknas;
   `STRIPE_SECRET_KEY` är en begränsad `rk_live_`-nyckel eller saknas (den fullständiga `sk_live_` ersatt och roterad);
   `ZOLTRA_SEARCH_HISTORY_UNVERIFIED` borttagen (eller medvetet beslut); `ZOLTRA_LEAD_SOURCE` = `scb`;
   `RESEND_API_KEY`, `AUTH_EMAIL_FROM`, `CRON_SECRET` och övriga i listan under "Drift och Production" finns.
3. **Migrering 29** i Neon Production (efter backupgren, som raderas inom 24 timmar efter verifiering): kör `docs/migrations/29-scb-retention.production.sql` i
   Neon SQL Editor med Production-grenen vald. Koden kräver kolumnerna, så migreringen ska köras före steg 4.
4. **Git:** `git switch main && git merge --ff-only origin/stripe-preview && git push origin main` (ingen force-push).
5. **Vercel:** vänta tills Production-bygget av `main` är klart. Bygget kräver `verify ok` mot Production-grenen i Neon
   och Blob; avbryts det, deploya inte om manuellt utan utred.
6. **Deployment Protection** (B2): ändra till *Standard Protection* först när steg 5 är klart.
7. **Efterkontroll (D4):** HEAD mot båda domänerna (200/307, ingen omdirigering till vercel.com, HSTS kvar), registrering och
   inloggning med ett nytt konto, `/api/billing/status` visar betalplanerna som ej köpbara, Vercel → Cron Jobs visar båda
   jobben, och nästa morgon en lyckad `cron_run` för båda.
8. **Larm** (B3) aktiveras samma dag som steg 6.
9. **Återställning vid fel:** Vercel → Deployments → "Promote" (eller "Instant Rollback") till den tidigare
   Production-deployen (`dd46f0d`), och slå på Deployment Protection igen. Databasen behöver ingen återställning:
   migrering 29 är additiv och den tidigare koden fungerar med de nya kolumnerna. Rensade SCB-uppgifter återställs inte
   (avsiktligt). Ändrade miljövariabler återställs för hand.

**Beroenden:** Deployment Protection måste vara av för att Stripe-webhooken, bekräftelse- och återställningslänkarna,
returadresserna från Stripe och besökarna ska nå sidan. Vercel Cron anropar Production med `CRON_SECRET` – kontrollera
efter steg 5 att körningarna lyckas. Better Auth litar bara på `BETTER_AUTH_URL` och de två produktionsdomänerna.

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
