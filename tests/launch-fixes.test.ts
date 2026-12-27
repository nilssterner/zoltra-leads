import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PROJECT_ROOT } from './helpers'
import { PLANS, type PlanId } from '@/lib/plans'
import { MAIL_INTEGRATIONS_ENABLED } from '@/lib/featureFlags'
import * as features from '@/lib/features'
import OutreachTab from '@/components/outreach/OutreachTab'
import TestmejlPage from '@/app/testmejl/page'
import { fetchBillingStatus, EMPTY_BILLING } from '@/lib/billing/types'
import GlobalError from '@/app/global-error'
import { hasNotes } from '@/components/outreach/PipelineView'
import LeadCard from '@/components/LeadCard'
import SavedLeadDetails from '@/components/outreach/SavedLeadDetails'
import ResultCards from '@/components/ResultCards'
import { EMAIL_BLOCKED_NOTICE, EMAIL_UNKNOWN_NOTICE, resultEmailBlock, savedEmailBlock } from '@/lib/leads/emailBlock'

// Regressionstester inför lansering: avstängda e-postfunktioner, testinkorgen och statushämtningen.

test('e-postintegrationerna är avstängda: ingen plan kan skicka eller följa upp, och flaggan är densamma överallt', () => {
  assert.equal(MAIL_INTEGRATIONS_ENABLED, false)
  assert.equal(features.MAIL_INTEGRATIONS_ENABLED, false)
  for (const plan of Object.values(PLANS)) {
    assert.equal(plan.canSendEmail, false, plan.id)
    assert.equal(plan.canAutoFollowUp, false, plan.id)
  }
})

test('utskicksfliken visar bara sparade leads och statistik – inga Gmail/Outlook, utskick, sekvenser eller logg', () => {
  for (const planId of Object.keys(PLANS) as PlanId[]) {
    const quota = { planId, creditsUsed: 0, creditsLimit: 0, leadSearchesUsed: 0, leadSearchesLimit: 0 }
    const html = renderToStaticMarkup(createElement(OutreachTab, { quota, result: null, prospectName: '', prospectEmail: '' }))
    assert.match(html, /Sparade leads/, planId)
    assert.ok(!/Sekvenser|Utskickslogg|>Skicka<|Gmail|Outlook|Koppla/.test(html), `${planId}: avstängd funktion visas`)
  }
})

test('/testmejl finns bara i lokal utveckling (404 i alla byggen, även Production och Preview)', () => {
  const env = process.env as Record<string, string | undefined>
  const saved = { NODE_ENV: env.NODE_ENV, VERCEL: env.VERCEL }
  try {
    for (const [nodeEnv, vercel] of [['production', '1'], ['production', undefined], ['test', undefined], ['development', '1']] as const) {
      env.NODE_ENV = nodeEnv
      if (vercel) env.VERCEL = vercel; else delete env.VERCEL
      assert.throws(() => TestmejlPage(), (e: { digest?: string }) => e?.digest === 'NEXT_NOT_FOUND', `${nodeEnv} VERCEL=${vercel}`)
    }
    env.NODE_ENV = 'development'
    delete env.VERCEL
    assert.ok(TestmejlPage(), 'lokal utveckling visar testinkorgen')
  } finally {
    env.NODE_ENV = saved.NODE_ENV
    if (saved.VERCEL === undefined) delete env.VERCEL; else env.VERCEL = saved.VERCEL
  }
})

test('statushämtningen skiljer på utloggad och tillfälligt fel', async () => {
  const original = globalThis.fetch
  const respond = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  try {
    globalThis.fetch = respond(200, { available: { pro: true, pro_max: true }, subscription: null }) as typeof fetch
    assert.equal((await fetchBillingStatus()).unavailable, undefined, 'utloggad: 200 utan abonnemang')
    globalThis.fetch = respond(503, { unavailable: true }) as typeof fetch
    assert.deepEqual(await fetchBillingStatus(), { ...EMPTY_BILLING, unavailable: true })
    globalThis.fetch = (async () => { throw new TypeError('nätverk') }) as typeof fetch
    assert.equal((await fetchBillingStatus()).unavailable, true, 'nätverksfel')
    globalThis.fetch = respond(429, {}) as typeof fetch
    assert.deepEqual(await fetchBillingStatus(), EMPTY_BILLING)
  } finally {
    globalThis.fetch = original
  }
  // Abonnemangssidan: fel visas med Försök igen och tolkas inte som utloggad
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/abonnemang/page.tsx'), 'utf8')
  assert.match(page, /setLoggedIn\(status\.unavailable \? null : Boolean\(status\.subscription\)\)/)
  assert.match(page, /billing\.unavailable \? \(/)
  assert.match(page, /tillfälligt fel[\s\S]{0,400}Försök igen/)
})

test('global-error: svensk felsida med Försök igen och Till startsidan, tillgänglig, utan tekniska detaljer', async () => {
  let resets = 0
  const error = Object.assign(new Error('relation "users" does not exist sk_live_hemlig anna@example.se'), { digest: 'abc123digest' })
  const html = renderToStaticMarkup(createElement(GlobalError, { error, reset: () => { resets++ } }))
  assert.match(html, /<html lang="sv">/)
  assert.match(html, /role="alert"/)
  assert.match(html, /aria-labelledby="global-error-title"/)
  assert.match(html, /<h1 id="global-error-title"[^>]*tabindex="-1"[^>]*>\s*Något gick fel/)
  assert.match(html, /<button type="button"[^>]*>Försök igen<\/button>/)
  assert.match(html, /<a href="\/"[^>]*>Till startsidan<\/a>/)
  assert.match(html, /focus-visible:ring-2/)
  for (const leak of ['relation', 'users', 'sk_live_', 'anna@example.se', 'abc123digest', 'Error']) assert.ok(!html.includes(leak), leak)
  assert.equal(resets, 0)
  const src = readFileSync(path.join(PROJECT_ROOT, 'app/global-error.tsx'), 'utf8')
  assert.match(src, /^'use client'/, 'klientkomponent (krav i Next.js)')
  assert.match(src, /onClick=\{\(\) => reset\(\)\}/)
  assert.ok(!/error\.(message|stack|digest)|\{error\}/.test(src), 'felets innehåll visas aldrig')
})

test('pipeline: synlig knapp Detaljer / anteckningar per lead, markering för anteckningar och fokus tillbaka vid stängning', () => {
  assert.equal(hasNotes({ notes: 'Ring på tisdag' }), true)
  for (const notes of [null, '', '   \n ']) assert.equal(hasNotes({ notes } as never), false, JSON.stringify(notes))

  const view = readFileSync(path.join(PROJECT_ROOT, 'components/outreach/PipelineView.tsx'), 'utf8')
  // Knappen: på varje rad, namngiven för skärmläsare, minst 44 px, synlig fokusring och samma öppning som namnet
  assert.match(view, /data-details-for=\{lead\.id\}\s+aria-label=\{`Detaljer och anteckningar för \$\{lead\.name\}`\}/)
  const button = view.slice(view.indexOf('data-details-for={lead.id}'), view.indexOf('Detaljer / anteckningar'))
  assert.match(button, /min-h-\[44px\]/)
  assert.match(button, /focus-visible:ring-2/)
  // Namnet i tabellen, namnet på mobilkortet och knappen (gemensam för tabell och kort) öppnar samma detaljvy
  assert.equal((view.match(/onClick=\{\(\) => openDetails\(lead\.id\)\}/g) ?? []).length, 3)
  // Markeringen visas bara när det finns anteckningar och har synlig text
  assert.match(view, /const notesBadge = \(lead: LeadContact\) => hasNotes\(lead\) && \(\s*<span[^>]*title="Leadet har anteckningar">Anteckning<\/span>/)
  assert.equal((view.match(/\{notesBadge\(lead\)\}/g) ?? []).length, 2, 'markeringen i tabellen och på kortet')
  // Fokus återgår till knappen för samma lead när detaljvyn stängs
  assert.match(view, /querySelectorAll<HTMLButtonElement>\(`\[data-details-for="\$\{CSS\.escape\(id\)\}"\]`\)/)
  assert.match(view, /buttons\.find\(b => b\.offsetParent !== null\) \?\? buttons\[0\]\)\?\.focus\(\)/, 'den synliga knappen (tabell eller kort)')
  // Ta bort finns kvar med samma bekräftelse
  assert.match(view, /aria-label=\{`Ta bort \$\{lead\.name\}`\}/)

  // Detaljvyn: Tillbaka-knapp med fokusring, fältet för anteckningar och uppföljning som tidigare
  const details = readFileSync(path.join(PROJECT_ROOT, 'components/outreach/SavedLeadDetails.tsx'), 'utf8')
  assert.match(details, /onClick=\{onClose\}[\s\S]{0,200}min-h-\[44px\][\s\S]{0,200}focus-visible:ring-2[\s\S]{0,100}Tillbaka till Pipeline/)
  assert.match(details, /<textarea id="saved-lead-notes"/)
  assert.match(details, /body: JSON\.stringify\(\{ notes, nextFollowUp: followUp \|\| null \}\)/)
})

test('pipeline på mobil: kort i stället för tabell, med namn, kontaktuppgifter, status, markering och åtgärder', () => {
  const view = readFileSync(path.join(PROJECT_ROOT, 'components/outreach/PipelineView.tsx'), 'utf8')
  const cards = view.slice(view.indexOf('<ul className="sm:hidden'), view.indexOf('</ul>'))
  assert.ok(cards.length > 100, 'kortlistan finns')
  assert.match(view, /<div className="hidden sm:block overflow-x-auto[^"]*">\s*<table/, 'tabellen bara från 640 px')
  for (const part of ['openDetails(lead.id)', '{notesBadge(lead)}', '{emailText(lead)}', '{statusControl(lead)}', '{followUp(lead)}', '{actions(lead)}', 'Hemsida ↗', 'Inga leads matchar filtren.']) {
    assert.ok(cards.includes(part), part)
  }
  assert.match(cards, /aria-label="Sparade leads"/)
  assert.match(cards, /min-w-0 break-words/, 'långa namn och adresser bryts i stället för att ge horisontell skrollning')
  assert.ok(!/overflow-x-auto|whitespace-nowrap[^"]*text-sm/.test(cards), 'ingen horisontell skrollning i korten')
  // Statusväljaren har ett namn för skärmläsare (används i tabell, kort och detaljvy)
  assert.match(view, /<select\s+value=\{lead\.status\}\s+aria-label=\{`Status för \$\{lead\.name\}`\}/)
})

test('reservkörning i GitHub Actions: daglig, utan behörigheter, hemligheten bara som header, larmar vid fel', () => {
  const wf = readFileSync(path.join(PROJECT_ROOT, '.github/workflows/scb-retention-backup.yml'), 'utf8')
  // Schema: en gång per dygn, långt efter Vercels jobb (03:30 och 04:15 UTC), samt manuell körning
  assert.match(wf, /- cron: '17 9 \* \* \*'/)
  const vercel = JSON.parse(readFileSync(path.join(PROJECT_ROOT, 'vercel.json'), 'utf8')) as { crons: { schedule: string }[] }
  assert.deepEqual(vercel.crons.map(c => c.schedule), ['30 3 * * *', '15 4 * * *'], 'Vercels scheman oförändrade')
  assert.match(wf, /workflow_dispatch: \{\}/)
  // Säkerhet: inga repobehörigheter, en körning åt gången, tidsgräns, avstängt tills variabeln är satt
  assert.match(wf, /^permissions: \{\}$/m)
  assert.match(wf, /concurrency:\n {2}group: scb-retention-backup\n {2}cancel-in-progress: false/)
  assert.match(wf, /timeout-minutes: 5/)
  assert.match(wf, /if: \$\{\{ vars\.ZOLTRA_BACKUP_CRON_ENABLED == 'true' \}\}/)
  // Hemligheten: bara från GitHub-hemligheter via miljövariabel, aldrig utskriven eller inbäddad i kommandot
  assert.match(wf, /CRON_SECRET: \$\{\{ secrets\.CRON_SECRET \}\}/)
  assert.equal((wf.match(/secrets\./g) ?? []).length, 1, 'bara CRON_SECRET')
  assert.match(wf, /-H "Authorization: Bearer \$\{CRON_SECRET\}"/)
  assert.ok(!/echo[^\n]*\$\{?CRON_SECRET\}?[^\n]*(\n|$)/.test(wf.replace(/if \[ -z "\$\{CRON_SECRET\}" \]/g, '')), 'hemligheten skrivs aldrig ut')
  assert.ok(!/set -x|--verbose|-v /.test(wf), 'ingen utförlig loggning av anropet')
  assert.ok(!/x-vercel-protection-bypass|bypass/i.test(wf.replace(/kringgår inte/g, '')), 'Deployment Protection kringgås inte')
  // Bara https, rätt endpoint, felstatus och misslyckad rensning ger röd körning
  assert.match(wf, /--proto '=https'/)
  assert.match(wf, /\$\{BASE_URL%\/\}\/api\/cron\/billing-sync/)
  assert.match(wf, /if \[ "\$\{status\}" != "200" \]; then[\s\S]{0,200}exit 1/)
  assert.match(wf, /if \[ "\$\{ran\}" = "null" \]; then[\s\S]{0,200}exit 1/)
  // Inga hemliga värden i filen
  assert.ok(!/(sk|rk)_(live|test)_|whsec_|Bearer [A-Za-z0-9]{8,}/.test(wf))
})

test('e-postspärr hos SCB: inget mejlförslag vid spärr eller okänd spärrstatus (säker standard); övriga tillåts', () => {
  const r = (emailStatus: string | undefined, contactStatus: string | undefined = 'loaded', sourceId = 'scb') => resultEmailBlock({ sourceId, emailStatus, contactStatus } as never)
  assert.equal(r('blocked'), 'blocked')
  for (const st of ['verified', 'unconfirmed', 'missing', 'suppressed']) assert.equal(r(st), null, st)
  for (const st of ['unverified', undefined, 'okänd']) assert.equal(r(st as never), 'unknown', String(st))
  for (const cs of ['pending', 'failed', 'not_loaded', 'unavailable', 'forbidden']) assert.equal(r('verified', cs as never), 'unknown', cs)
  assert.equal(resultEmailBlock({ sourceId: 'scb', emailStatus: 'verified' } as never), 'unknown', 'kontakter ej hämtade')
  assert.equal(r('blocked', 'loaded', 'google_places'), null, 'inte SCB: oförändrat')

  const sv = (lead: object) => savedEmailBlock({ source: 'scb', ...lead } as never)
  assert.equal(sv({ contact_meta: { email: { status: 'blocked' } } }), 'blocked')
  assert.equal(sv({ contact_meta: { email: { status: 'verified' } }, scb_check: { reason: 'channel', hidden: ['email'] } }), 'blocked', 'spärr vid senaste kontrollen')
  assert.equal(sv({ contact_meta: { email: { status: 'verified' } }, scb_check: { reason: 'advertising', hidden: ['email', 'phone'] } }), 'blocked', 'reklamspärr')
  assert.equal(sv({ contact_meta: { email: { status: 'verified' } }, scb_check: { reason: 'unverified', hidden: ['email'] } }), 'unknown', 'ej kontrollerad nyligen')
  assert.equal(sv({}), 'unknown', 'äldre lead utan sparad spärrstatus')
  assert.equal(sv({ contact_meta: { email: { status: 'verified' } } }), null)
  assert.equal(sv({ contact_meta: { email: { status: 'missing' } }, scb_check: { reason: 'channel', hidden: ['phone'] } }), null, 'bara telefonen spärrad')
  assert.equal(savedEmailBlock({ source: null } as never), null)

  const base = { id: 'scb:7001', sourceId: 'scb', name: 'Spärr AB (testdata)', address: 'Gatan 1', contactStatus: 'loaded' }
  const card = (lead: object) => renderToStaticMarkup(createElement(LeadCard, { lead: lead as never, onSelect: () => {}, onSave: () => {} }))
  const blocked = card({ ...base, emailStatus: 'blocked' })
  assert.ok(blocked.includes(EMAIL_BLOCKED_NOTICE))
  assert.match(blocked, /<button type="button" disabled=""[^>]*>Skapa mejl till detta företag<\/button>/)
  const pending = card({ ...base, contactStatus: 'pending' })
  assert.ok(pending.includes(EMAIL_UNKNOWN_NOTICE))
  assert.match(pending, /disabled=""[^>]*>Skapa mejl till detta företag/)
  const open = card({ ...base, emailStatus: 'verified', email: 'info@ok.example' })
  assert.ok(!open.includes(EMAIL_BLOCKED_NOTICE) && !open.includes(EMAIL_UNKNOWN_NOTICE))
  assert.ok(!/disabled=""[^>]*>Skapa mejl till detta företag/.test(open))

  const lead = { id: 'l1', name: 'Spärr AB', email: '', company: '', status: 'ny', notes: '', source: 'scb', created_at: new Date(), updated_at: new Date() }
  const props = { statusControl: null, onClose: () => {}, onRemove: () => {}, onCreateEmail: () => {} }
  const details = (l: object) => renderToStaticMarkup(createElement(SavedLeadDetails, { ...props, lead: { ...lead, ...l } as never }))
  const d1 = details({ contact_meta: { email: { status: 'blocked' } } })
  assert.ok(d1.includes(EMAIL_BLOCKED_NOTICE) && !d1.includes('>Skapa mejl<'))
  const d2 = details({})
  assert.ok(d2.includes(EMAIL_UNKNOWN_NOTICE) && !d2.includes('>Skapa mejl<'), 'okänd status blockeras')
  const d3 = details({ contact_meta: { email: { status: 'verified' } } })
  assert.ok(!d3.includes(EMAIL_BLOCKED_NOTICE) && !d3.includes(EMAIL_UNKNOWN_NOTICE) && d3.includes('>Skapa mejl<'))
  const manual = renderToStaticMarkup(createElement(SavedLeadDetails, { ...props, lead: { ...lead, source: null } as never }))
  assert.ok(manual.includes('>Skapa mejl<'), 'manuella leads oförändrade')
})

test('mejlförslagen märks som skrivna med AI', () => {
  const result = { customerAnalysis: '', linkedinMessage: '', followUpEmail: '', subjectLines: ['Ämne'],
    emails: [{ title: 'Förslag 1', subject: 'Ämne', body: 'Text' }] }
  const html = renderToStaticMarkup(createElement(ResultCards, { result, onExport: () => {} } as never))
  assert.match(html, /Skrivna med AI\. Läs igenom och anpassa innan du skickar/)
})
