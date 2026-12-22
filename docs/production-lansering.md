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

## Kvar att besluta (blockerar lansering)

Uppdaterat 2026-12-22. Juridiska frågor: se den prioriterade checklistan i `docs/legal-review-2026.md`, avsnitt 7.
Drift, larm, Deployment Protection och CSP: se `docs/drift-och-overvakning.md`.

- Google Places-data: Production har 0 sparade leads men 1 mejlgenerering – avgör om den ska rensas.
- Stripe skarpt läge (`ZOLTRA_STRIPE_LIVE=1`, begränsad `rk_live_`-nyckel, pilotlista) efter beslut om ångerrätt,
  återbetalning och tvist. Introduktionserbjudandet har upphört (2026-12-21).
- Juristgranskning av villkor och integritetspolicy, och om befintliga användare ska godkänna nya versioner
  (`lib/legal.ts`; i dag sparas godkännandet bara vid registrering och köp).
- Överföring till tredje land: Vercel- och Neon-region m.fl. SCB-uppgifter skickas inte till Anthropic.
- Vercel Deployment Protection omfattar i dag Production (kontroll 2026-12-22).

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
