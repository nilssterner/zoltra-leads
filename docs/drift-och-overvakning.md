# Drift och övervakning inför lansering

Gäller stripe-preview efter commit dd46f0d. Inga externa tjänster används: loggarna är JSON-rader i Vercels
funktionsloggar (`lib/log.ts`, `opsLog`), och larm sätts upp i Vercel och Stripe. Loggarna innehåller id-nummer från
Stripe för händelser, typer, utfall, antal och tider – aldrig e-postadresser, kund- eller abonnemangs-id, tokens,
nycklar eller webhookhemligheter (felmeddelanden rensas med `scrubMessage`).

> **Vercel Hobby (2026-12-23):** larm finns bara i Pro/Enterprise (Observability Plus) och runtime-loggar sparas
> 1 timme. Tabellen nedan förutsätter Pro. Se B11 och A4 i `docs/production-lansering.md`.

## Driftavisering via e-post (A4, implementerad 2026-12-23)

`lib/opsAlert.ts` skickar ett mejl till administratören (`ADMIN_EMAIL`, i dag nils@zoltra.se, i
`lib/billing/reviewNotify.ts`) via samma Resend-utskick som systemmejlen.

| Källa | När | Kategori |
|---|---|---|
| `/api/cron/billing-sync` | gallringen, rensningen av SCB-uppgifter, aviseringarna för granskningsärenden eller Stripe-avstämningen misslyckas | `prune_lead_searches:…`, `scb_retention:…`, `review_notifications:…`, `stripe_sync:…` |
| `/api/cron/scb-recheck` | rensningen av SCB-uppgifter, misslyckade kontroller, spärrar äldre än 10 dagar, eller körningen kan inte göras | `scb_retention:…`, `checks_failed`, `stale_over_10_days`, felklass |
| `/api/stripe/webhook` | oväntat fel (inte `retry_later`) eller Stripe inte konfigurerat | felklass, `not_configured` |

- **Innehåll:** jobb, tidpunkt i UTC, miljö (Production, Preview eller lokal), felkategori (klassnamn och felkod)
  och en kort fast beskrivning, som rensas med `scrubMessage`. Aldrig felmeddelanden, personuppgifter, nycklar,
  tokens eller anslutningssträngar.
- **Upprepning:** högst ett mejl per jobb, kategori och dygn (UTC), även mellan serverinstanser och efter omstarter.
  Nyckeln `zoltra-ops-Production-<jobb>-<kategori>-<YYYY-MM-DD>` skickas som Resends idempotensnyckel (Resend lagrar
  den i 24 timmar); ett 409-svar från Resend räknas som dubblett. Samma instans hoppar dessutom över anropet.
  Ingen databas behövs.
- **Miljö:** bara Vercel Production skickar mejl. Preview och lokalt loggas aviseringen som
  `"zoltra":"ops_alert"` med `"outcome":"skipped"`, så att testhändelser i Preview aldrig ger mejl.
- **Tillförlitlighet:** aviseringen kastar aldrig och ändrar inte jobbets svar. Ett misslyckat utskick loggas som
  `"zoltra":"ops_alert"` med `"outcome":"failed"`. Lyckade körningar ger inget mejl.

**Aktivering inför lansering:** kräver bara att `RESEND_API_KEY` och `AUTH_EMAIL_FROM` finns i miljön (redan krav för
systemmejlen) och att avsändardomänen är verifierad i Resend. Kontrollera efter Production-deploy att mejl kan tas
emot på administratörsadressen. **Inte täckt:** uteblivna körningar (jobbet körs inte alls) – kräver larm i Vercel
Pro (B11) eller daglig kontroll under Vercel → Cron Jobs.

## Larmregler för Vercel Pro (förberedda, inte uppsatta)

Kräver B11 (Pro med Observability Plus). Kontrollera i Vercel vilka larmtyper som finns för planen.
1. **5xx:** anomalilarm för fel per route (inbyggt i Observability Plus), mottagare administratören. Prioritet: kritisk.
2. **Webhookfel:** larm på loggrader med `"zoltra":"stripe_webhook"` och `"outcome":"error"`, `not_configured` eller
   `mode_rejected`. Kompletteras av A4-mejl (första felet per dygn) och Stripes egna webhooklarm i Live.
3. **Uteblivna cron-körningar:** larm när ingen loggrad `"zoltra":"cron_run"` med `"job":"billing-sync"` har setts på
   26 timmar (och motsvarande för `scb-recheck`). Om planen inte stöder larm på frånvaro av loggrader:
   - **utan ny tjänst:** daglig kontroll under Vercel → Cron Jobs (senaste körning och status);
   - **med en extern pulstjänst** (finns gratisnivåer, kräver ditt godkännande och en liten kodändring): cron-jobbet
     anropar en hemlig puls-URL efter varje lyckad körning, och tjänsten larmar när pulsen uteblir. Det är det enda
     sättet att upptäcka uteblivna körningar helt oberoende av Vercel.
4. **`server_error`**, `cron_step` och `ops_alert` med `"outcome":"failed"`: larm på loggfrågor, prioritet hög/medel.

## SCB-lagring (rensning efter 28 dagar)

Båda dagliga cron-jobben kör `purgeExpiredScbData()` (`lib/leads/scbRetention.ts`) med ett transaktionslås, så att
bara en körning rensar åt gången och en utebliven körning inte räcker för att överskrida 30 dagar. Resultatet loggas
(`cron_run` med `scbPurge` i billing-sync, `cron_step` med `step: scb_retention` i scb-recheck); fel ger `cron_step`,
`ok:false` och A4-avisering. Larm: `cron_step` med `scb_retention` och fel ska behandlas som **hög** prioritet,
eftersom upprepade fel kan ge lagring längre än SCB:s villkor.

**Uteblivna cron-körningar:** statusanropet (vid sidvisning) kontrollerar högst var tionde minut per instans om SCB-
uppgifter är mer än ett dygn försenade (`catchUpOverdueScbPurge`). Då körs rensningen direkt, loggraden
`"zoltra":"scb_retention_overdue"` skrivs och administratören aviseras (`scb-retention` / `cron_overdue`, bara i
Production). Larm: `scb_retention_overdue` är **kritiskt** – det betyder att cron-jobben inte har körts. Utan trafik
upptäcks det inte; daglig kontroll under Vercel → Cron Jobs eller en extern pulstjänst täcker det fallet.

**Kvarstående risk:** uteblir båda cron-jobben **och** saknas trafik på webbplatsen sker ingen rensning och inget larm.
**Reservkörning i GitHub Actions (införd i repot, aktiveras manuellt):** `.github/workflows/scb-retention-backup.yml`
anropar `GET <ZOLTRA_PRODUCTION_URL>/api/cron/billing-sync` med `Authorization: Bearer <CRON_SECRET>` en gång per dygn
(09:17 UTC, långt efter Vercels jobb) och kan startas manuellt. Körningen blir röd – och GitHub mejlar – om svaret inte
är 200 eller om `scbPurge` i svaret är `null` (rensningen misslyckades). `scbPurge.ran = false` betyder att en annan
körning höll låset och är inget fel. Dubbelkörning är ofarlig (lås och idempotens). Arbetsflödet har inga
repobehörigheter, kringgår inte Deployment Protection och skriver aldrig ut hemligheten.

**Manuella inställningar i GitHub (repo → Settings → Secrets and variables → Actions):**
1. *Secrets:* `CRON_SECRET` – samma värde som i Vercel Production.
2. *Variables:* `ZOLTRA_PRODUCTION_URL` = `https://zoltraleads.se` och `ZOLTRA_BACKUP_CRON_ENABLED` = `true`
   (sätts först när Production är öppen, B2 – annars blir varje körning röd).
3. Kontrollera att e-postaviseringar för misslyckade Actions-körningar är påslagna (GitHub → Settings → Notifications).
4. Schemalagda arbetsflöden körs bara från `main`; filen blir aktiv efter merge. Testa med "Run workflow".
5. GitHub kan försena eller hoppa över schemalagda körningar vid hög belastning och stänger av schemat i repon utan
   aktivitet på 60 dagar – kontrollera Actions-fliken.

## Logghändelser och larmnivåer

| Händelse (`"zoltra":…`) | Villkor | Nivå | Åtgärd |
|---|---|---|---|
| `stripe_webhook` | `"outcome":"error"` | **Kritisk** – direkt | Läs `errorName`/`errorCode`; Stripe försöker igen |
| `stripe_webhook` | `"outcome":"not_configured"` eller `"mode_rejected"` | **Kritisk** – direkt | Fel nyckel, hemlighet eller läge i miljön |
| `stripe_webhook` | `"outcome":"invalid_signature"` > 5 per timme | Hög | Fel webhookhemlighet eller okänd avsändare |
| `stripe_webhook` | `"outcome":"retry_later"` för samma `eventId` > 1 timme | Hög | Händelse kan inte kopplas till konto (t.ex. händelser från en annan miljö) |
| `cron_run` | `"ok":false` | Hög | Läs `stripe`, `pruned`, `errorName` |
| `cron_run` med `"job":"billing-sync"` | ingen rad på 26 timmar | Hög | Utebliven körning (schema 03.30 UTC, `vercel.json`) |
| `cron_run` med `"job":"scb-recheck"` | ingen rad på 26 timmar (när aktiverad) | Medel | Utebliven körning (04.15 UTC) |
| `cron_step` | valfri | Medel | Delsteg misslyckades (gallring, aviseringar) |
| `server_error` | > 10 per 15 minuter, eller valfri för `/api/billing/*` och `/api/account/*` | Hög | `route` och `errorCode` |
| `review_notifications` | valfri | Medel | Aviseringar om granskningsärenden; tas igen av cron |
| HTTP 5xx (Vercel) | > 2 % av anropen under 5 minuter | Hög | Övergripande fel |

**Uteblivna cron-körningar:** varje körning skriver exakt en `cron_run`-rad, även när Stripe inte är konfigurerat.
Ett larm på *frånvaro* av raden under 26 timmar (schema + marginal) i Vercels loggfrågor eller logglarm upptäcker
uteblivna körningar. Kontrollera dessutom manuellt under Vercel → Cron Jobs att senaste körningen lyckades.

**Stripe:** aktivera e-postlarm för misslyckade webhookleveranser (Developers → Webhooks) i Live. Stripe försöker
igen i upp till tre dygn; billing-sync tar dessutom igen händelser från de senaste sju dygnen.

## Lanseringshinder: Vercel Deployment Protection

Kontroll 2026-12-22 (skrivskyddade HEAD-anrop): `https://zoltraleads.se` och `https://www.zoltraleads.se` svarar 302
till `vercel.com/sso-api`. Production är alltså skyddad av Vercel Authentication. Följder:
- besökare och kunder kommer inte in,
- Stripe-webhooks till Production blockeras (Stripe kan inte logga in),
- länkar i bekräftelse- och återställningsmejl och returadresser från Stripe Checkout och kundportalen fungerar inte.

**Säkert förfarande för att öppna Production**
1. Kontrollera först: Stripe Live avstängt (`ZOLTRA_STRIPE_LIVE` saknas), ingen `sk_test_`/`rk_test_` i Production
   (avvisas ändå i koden), senaste deploy av `main` lyckad, migreringar 28.
2. Vercel → Settings → Deployment Protection: ändra Vercel Authentication från skydd av alla deployments till
   *Standard Protection* (bara Preview och genererade deploymentadresser skyddas). Preview förblir skyddad.
3. Kontrollera efteråt med HEAD mot båda domänerna: 200 eller 307 till `www`, ingen omdirigering till `vercel.com`,
   och att `strict-transport-security` finns kvar.
4. Använd inte *Protection Bypass for Automation* för Production som permanent lösning (hemligheten hamnar i
   webhookadressen).

**Måste vara publikt åtkomligt i Production**
- Hela webbplatsen (sidor och `/_next/*`).
- `POST /api/stripe/webhook` – Stripe-webhook (signaturverifierad).
- `/api/auth/*` – Better Auth: inloggning, registrering, bekräftelse- och återställningslänkar.
- Returadresser: `/?betalning=klar`, `/?betalning=avbruten`, `/abonnemang?uppdaterad=1`.
- `GET /api/cron/billing-sync` och `GET /api/cron/scb-recheck` anropas av Vercel Cron med `CRON_SECRET`.
  Verifiera i Vercel → Cron Jobs att körningarna lyckas efter ändringen.
- Övriga API-routes kräver inloggning (session) och behöver bara vara nåbara för inloggade användare.

## CSP (Report-Only i Preview)

`Content-Security-Policy-Report-Only` sätts bara när `VERCEL_ENV=preview` (`next.config.js`). Ingen skarp CSP ännu.

**Verifiering i Preview**
1. Öppna Preview i en webbläsare med utvecklarverktyg, konsolen öppen och "Preserve log" aktiverat.
2. Gå igenom: startsidan, sökning, mejlförslag, sparade leads, konto (export och radering avbruten), prissidan och
   köprutan, Stripe Checkout (omdirigering) och tillbaka, `/abonnemang` och kundportalen, `/admin/granskning`,
   samtliga juridiska sidor, inloggning, registrering och bekräftelselänk.
3. Notera varje rapport "Content-Security-Policy-Report-Only … violates". Förväntade och ofarliga: Vercels
   verktygsfält i Preview (`vercel.live`).
4. Andra rapporter: utred orsaken. Lägg till en källa i policyn bara om den behövs och inte är en extern domän som
   kan undvikas.
5. När inga oväntade rapporter finns: beslut om skarp `Content-Security-Policy` i Production, separat ändring med test.
