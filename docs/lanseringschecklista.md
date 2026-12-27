# Lanseringschecklista – återstående uppgifter (27 december 2026)

Bara det som återstår, i ordning. Detaljer: `docs/production-lansering.md` (steg för deploy) och
`docs/drift-och-overvakning.md` (larm, GitHub Actions).

## 1. Juridik (först)
- [ ] Skicka `docs/juristpaket/` (börja med `index.md`) till juristen – svar på juristens sex krav.
- [ ] Ange gatunummer och bekräfta övriga företagsuppgifter (`docs/juristpaket/index.md`, avsnitt 5).
- [ ] Hämta och arkivera leverantörernas biträdesavtal och överföringsmekanismer (`docs/juristpaket/leverantorer.md`).
- [ ] Efter godkännande: aktivera biträdesavtalet, artikel 14-lösningen och Data Act-villkoret (ny version och hash).
- [ ] Skicka `docs/scb-forfragan.md` till SCB och spara det skriftliga svaret.
- [ ] Ändra texterna enligt juristens besked (ny version och hash), ta bort `LEGAL_DRAFT` och `JURIST`-kommentarerna.
- [ ] Vid behov: biträdesavtal i villkoren, lagringstid för granskningsärenden (migrering 30).
- [ ] Kontrollera biträdesavtal hos Vercel, Neon, Anthropic, Stripe och Resend.

## 2. Vercel Pro (när juridiken är klar)
- [ ] Uppgradera till Pro (Hobby får inte användas kommersiellt).
- [ ] Sätt upp larm: fel i webhooken, `cron_run` med `ok:false`, `scb_retention_overdue`, `server_error`, 5xx.

## 3. Production
- [ ] Kontrollera miljövariabler i Production (namn och prefix enligt `production-lansering.md`).
- [ ] Merge `stripe-preview` → `main` (fast-forward) och vänta på Ready.
- [ ] Öppna Production (Deployment Protection → Standard Protection).
- [ ] Efterkontroll: domänerna, registrering, sökning, Pipeline, export; nästa morgon `cron_run` för båda jobben.
- [ ] Informera användarna (nya villkor och 28-dagarsrensningen).
- [ ] Radera nya backupgrenar som innehåller SCB-uppgifter inom 24 timmar efter verifiering.

## 4. GitHub Actions (efter att Production är öppen)
- [ ] Secret `CRON_SECRET`, variablerna `ZOLTRA_PRODUCTION_URL` och `ZOLTRA_BACKUP_CRON_ENABLED=true`.
- [ ] Provkör "SCB-rensning (reserv)" manuellt och kontrollera att körningen är grön.

## 5. Stripe (sist)
- [ ] Sandboxen "Zoltra lokal" och testköp (del C).
- [ ] Begränsad `rk_live_`-nyckel, live-webhook, kundportal, pilotlista, `ZOLTRA_STRIPE_LIVE=1`.
- [ ] Pilotköp med en tillåten användare, återbetalning och uppsägning.
