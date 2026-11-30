import { sentEmails } from './setup'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request, cookiesFrom, waitForEmail, startTestDatabase, startMockClaude, load, createVerifiedUser, PROJECT_ROOT, type TestDb } from './helpers'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as GenerateEmailRoute from '@/app/api/generate-email/route'
import type * as HistoryRoute from '@/app/api/history/route'
import type * as HistoryItemRoute from '@/app/api/history/[id]/route'
import type * as LeadsRoute from '@/app/api/leads/route'
import type * as LeadItemRoute from '@/app/api/leads/[id]/route'
import type * as LeadStatusRoute from '@/app/api/leads/[id]/status/route'
import type * as StatsRoute from '@/app/api/stats/route'
import { readFileSync } from 'fs'
import path from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog'
import ConfirmSignOutDialog from '@/components/ConfirmSignOutDialog'
import { deleteSavedLead } from '@/lib/leads/leadDeletion'
import { withoutSavedLead } from '@/lib/leads/selection'
import { filterPipeline, followUpState, localToday } from '@/lib/pipelineFilters'
import type { LeadContact } from '@/lib/db/types'
import LeadCard from '@/components/LeadCard'

// Historik, sparade leads, pipeline/statistik, glömt lösenord och personlig licens (max 2 inloggningar).

let db: TestDb
let claude: Awaited<ReturnType<typeof startMockClaude>>
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let generate: typeof GenerateEmailRoute.POST
let history: typeof HistoryRoute
let historyItem: typeof HistoryItemRoute
let leads: typeof LeadsRoute
let leadItem: typeof LeadItemRoute
let leadStatus: typeof LeadStatusRoute
let stats: typeof StatsRoute
let anna: string
let bertil: string

const params = (id: string) => ({ params: Promise.resolve({ id }) })
const RESULT = JSON.stringify({
  customerAnalysis: 'Ett kafé.', linkedinMessage: 'Hej', followUpEmail: 'Uppföljning',
  emails: [{ subject: 'A', body: 'Ett' }, { subject: 'B', body: 'Två' }, { subject: 'C', body: 'Tre' }],
})
const EMAIL_BODY = {
  companyName: 'Test AB', companyDescription: 'Kaffe', productService: 'Kaffe', targetAudience: 'Kaféer', companyCity: 'Göteborg',
  prospectName: 'Kafé Ett', prospectEmail: '', prospectWebsite: '', prospectIndustry: 'Kafé', prospectProblem: '',
  tone: 'Personlig', length: 'Kort', language: 'Svenska', cta: 'Boka möte',
  leadContext: '- Kafé Ett | Storgatan 1', previousSubjects: ['X'], hemligtFalt: 'ska inte sparas',
}

before(async () => {
  claude = await startMockClaude()
  claude.respond(() => ({ status: 200, text: RESULT }))
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  authRoute = load('@/app/api/auth/[...all]/route')
  generate = load<typeof GenerateEmailRoute>('@/app/api/generate-email/route').POST
  history = load('@/app/api/history/route')
  historyItem = load('@/app/api/history/[id]/route')
  leads = load('@/app/api/leads/route')
  leadItem = load('@/app/api/leads/[id]/route')
  leadStatus = load('@/app/api/leads/[id]/status/route')
  stats = load('@/app/api/stats/route')
  anna = await createVerifiedUser(authRoute, 'anna@example.se')
  bertil = await createVerifiedUser(authRoute, 'bertil@example.se')
})
after(async () => {
  await stopDb()
  await claude.stop()
})

const creditsOf = async (email: string) => Number((await db.query<{ n: number }>(
  `SELECT COALESCE(SUM(credits_used), 0) AS n FROM usage_counters u JOIN users ON users.id = u.user_id WHERE users.email = $1`, [email]
)).rows[0].n)

// ─── Historik ──────────────────────────────────────────────────────────────

let historyId: string

test('historik: varje generering sparas på kontot utan extra kostnad – bara kända formulärfält', async () => {
  const res = await generate(request('/api/generate-email', { body: EMAIL_BODY, cookie: anna }))
  assert.equal(res.status, 200)
  historyId = (await res.json()).historyId
  assert.match(historyId, /^[0-9a-f-]{36}$/)

  const { entries } = await (await history.GET(request('/api/history', { cookie: anna }))).json()
  assert.equal(entries.length, 1)
  assert.equal(entries[0].formData.prospectName, 'Kafé Ett')
  assert.equal(entries[0].formData.tone, 'Personlig')
  assert.equal(entries[0].result.emails.length, 3)
  assert.equal(entries[0].selected, null)
  assert.ok(!('hemligtFalt' in entries[0].formData) && !('leadContext' in entries[0].formData))
  assert.equal(await creditsOf('anna@example.se'), 1)
})

test('historik: valt och redigerat mejl sparas gratis och följer med historiken', async () => {
  const res = await historyItem.PUT(request(`/api/history/${historyId}`, {
    method: 'PUT', body: { index: 1, subject: 'Nytt ämne', body: 'Min redigerade text' }, cookie: anna,
  }), params(historyId))
  assert.equal(res.status, 200)
  const { entries } = await (await history.GET(request('/api/history', { cookie: anna }))).json()
  assert.deepEqual(entries[0].selected, { index: 1, subject: 'Nytt ämne', body: 'Min redigerade text' })
  assert.equal(await creditsOf('anna@example.se'), 1)

  const invalid = await historyItem.PUT(request(`/api/history/${historyId}`, {
    method: 'PUT', body: { index: 7, subject: 'x', body: 'y' }, cookie: anna,
  }), params(historyId))
  assert.equal(invalid.status, 400)
})

test('historik: andra konton kan inte läsa, ändra eller radera den', async () => {
  assert.deepEqual((await (await history.GET(request('/api/history', { cookie: bertil }))).json()).entries, [])
  const put = await historyItem.PUT(request(`/api/history/${historyId}`, {
    method: 'PUT', body: { index: 0, subject: 'Kapad', body: 'Kapad' }, cookie: bertil,
  }), params(historyId))
  assert.equal(put.status, 404)
  assert.equal((await historyItem.DELETE(request(`/api/history/${historyId}`, { method: 'DELETE', cookie: bertil }), params(historyId))).status, 404)
  await history.DELETE(request('/api/history', { method: 'DELETE', cookie: bertil }))
  assert.equal((await (await history.GET(request('/api/history', { cookie: anna }))).json()).entries.length, 1)
  assert.equal((await history.GET(request('/api/history'))).status, 401)
})

test('historik: kontoinnehavaren kan rensa sin historik', async () => {
  await history.DELETE(request('/api/history', { method: 'DELETE', cookie: anna }))
  assert.deepEqual((await (await history.GET(request('/api/history', { cookie: anna }))).json()).entries, [])
})

// ─── Sparade leads, pipeline och statistik ─────────────────────────────────

let leadId: string

test('sparade leads: Free kan spara ett lead utan e-post, och samma plats sparas bara en gång', async () => {
  const lead = { name: 'Kafé Ett', placeId: 'places/abc', website: 'https://kafe.example', phone: '031-123', address: 'Storgatan 1' }
  const first = await leads.POST(request('/api/leads', { body: lead, cookie: anna }))
  assert.equal(first.status, 201)
  leadId = (await first.json()).lead.id
  const again = await leads.POST(request('/api/leads', { body: lead, cookie: anna }))
  assert.equal((await again.json()).lead.id, leadId)

  const { leads: list } = await (await leads.GET(request('/api/leads', { cookie: anna }))).json()
  assert.equal(list.length, 1)
  assert.equal(list[0].email, '')
  assert.equal(list[0].phone, '031-123')
  assert.equal(await creditsOf('anna@example.se'), 1, 'att spara kostar inga krediter')
})

test('sparade leads: ogiltig indata avvisas', async () => {
  assert.equal((await leads.POST(request('/api/leads', { body: { name: '' }, cookie: anna }))).status, 400)
  assert.equal((await leads.POST(request('/api/leads', { body: { name: 'X', email: 'inte-en-adress' }, cookie: anna }))).status, 400)
})

test('sparade leads: SCB-leadets bransch, storlek och kontaktuppgifternas källa sparas; okända värden och äldre leads fungerar', async () => {
  const scbLead = {
    name: 'Bageri Två AB', placeId: 'scb:detalj-1', source: 'scb', email: 'info@bageri.example', phone: '031-456', address: 'Gatan 2',
    industry: 'Bageriverksamhet', sizeClass: '5–9 anställda',
    contactMeta: { email: { source: 'scb', status: 'verified', scope: 'workplace' }, phone: { source: 'hittepå', status: 'unconfirmed', scope: 'company', extra: 'x' }, website: { status: 'påhittad' } },
  }
  const saved = await (await leads.POST(request('/api/leads', { body: scbLead, cookie: anna }))).json()
  // Sparas igen utan uppgifterna (t.ex. äldre klient): de sparade värdena skrivs inte över
  await leads.POST(request('/api/leads', { body: { name: scbLead.name, placeId: scbLead.placeId, source: 'scb' }, cookie: anna }))
  const google = await (await leads.POST(request('/api/leads', { body: { name: 'Kafé Tre', placeId: 'places/tre', industry: 'Kafé', contactMeta: scbLead.contactMeta }, cookie: anna }))).json()

  const { leads: list } = await (await leads.GET(request('/api/leads', { cookie: anna }))).json()
  const row = list.find((l: { id: string }) => l.id === saved.lead.id)
  assert.equal(row.industry, 'Bageriverksamhet')
  assert.equal(row.size_class, '5–9 anställda')
  assert.deepEqual(row.contact_meta, { email: { source: 'scb', status: 'verified', scope: 'workplace' }, phone: { status: 'unconfirmed', scope: 'company' } })
  const other = list.find((l: { id: string }) => l.id === google.lead.id)
  assert.equal(other.industry, null, 'bara SCB-leads får bransch och källor')
  assert.equal(other.contact_meta, null)
  const older = list.find((l: { id: string }) => l.id === leadId)
  assert.equal(older.contact_meta, null, 'äldre lead utan uppgifterna')

  for (const id of [saved.lead.id, google.lead.id]) {
    await leadItem.DELETE(request(`/api/leads/${id}`, { method: 'DELETE', cookie: anna }), params(id))
  }
})

test('sparade leads: anteckningar och nästa uppföljning sparas, kan rensas och bara av kontoinnehavaren', async () => {
  const patch = (body: unknown, cookie = anna) => leadItem.PATCH(request(`/api/leads/${leadId}`, { method: 'PATCH', body, cookie }), params(leadId))
  const saved = await patch({ notes: '  Ring efter lunch  ', nextFollowUp: '2026-12-01' })
  assert.equal(saved.status, 200)
  assert.equal((await saved.json()).lead.next_follow_up, '2026-12-01')
  let { leads: list } = await (await leads.GET(request('/api/leads', { cookie: anna }))).json()
  assert.equal(list[0].notes, 'Ring efter lunch')
  assert.equal(list[0].next_follow_up, '2026-12-01')

  assert.equal((await patch({ notes: 'X', nextFollowUp: '2026-02-30' })).status, 400, 'ogiltigt datum')
  assert.equal((await patch({ nextFollowUp: null })).status, 400, 'anteckningar krävs som text')
  assert.equal((await patch({ notes: 'Bertils', nextFollowUp: null }, bertil)).status, 404, 'annat konto')

  assert.equal((await patch({ notes: '', nextFollowUp: null })).status, 200)
  ;({ leads: list } = await (await leads.GET(request('/api/leads', { cookie: anna }))).json())
  assert.equal(list[0].notes, '')
  assert.equal(list[0].next_follow_up, null, 'datumet kan rensas')
})

test('sparade leads: andra konton ser dem inte och kan inte ta bort dem', async () => {
  assert.deepEqual((await (await leads.GET(request('/api/leads', { cookie: bertil }))).json()).leads, [])
  assert.equal((await leadItem.DELETE(request(`/api/leads/${leadId}`, { method: 'DELETE', cookie: bertil }), params(leadId))).status, 404)
  // Bertil kan spara samma Google-plats i sitt eget konto
  assert.equal((await leads.POST(request('/api/leads', { body: { name: 'Kafé Ett', placeId: 'places/abc' }, cookie: bertil }))).status, 201)
})

test('statistik bygger på sparade leads, egna statusar och verklig förbrukning', async () => {
  const second = (await (await leads.POST(request('/api/leads', { body: { name: 'Kafé Två', placeId: 'places/def' }, cookie: anna }))).json()).lead.id
  const third = (await (await leads.POST(request('/api/leads', { body: { name: 'Kafé Tre' }, cookie: anna }))).json()).lead.id
  const setStatus = (id: string, status: string) => leadStatus.PUT(
    request(`/api/leads/${id}/status`, { method: 'PUT', body: { status }, cookie: anna }), params(id))
  await setStatus(leadId, 'möte_bokat')
  await setStatus(second, 'kontaktad')
  await setStatus(third, 'ny')

  const data = await (await stats.GET(request('/api/stats', { cookie: anna }))).json()
  assert.deepEqual(data, { savedLeads: 3, contacted: 2, replied: 1, meetings: 1, replyRate: 50, leadSearches: 0, generations: 1 })

  const other = await (await stats.GET(request('/api/stats', { cookie: bertil }))).json()
  assert.equal(other.savedLeads, 1)
  assert.equal(other.meetings, 0)
})

test('sparade leads: kontoinnehavaren kan ta bort ett lead', async () => {
  assert.equal((await leadItem.DELETE(request(`/api/leads/${leadId}`, { method: 'DELETE', cookie: anna }), params(leadId))).status, 200)
  assert.equal((await (await stats.GET(request('/api/stats', { cookie: anna }))).json()).savedLeads, 2)
})

test('pipeline: borttagning efter bekräftelse tar bort leadet och uppdaterar statistiken; fel lämnar det kvar', async () => {
  const id = (await (await leads.POST(request('/api/leads', { body: { name: 'Kafé Bekräfta' }, cookie: anna }))).json()).lead.id
  const savedBefore = (await (await stats.GET(request('/api/stats', { cookie: anna }))).json()).savedLeads
  const creditsBefore = await creditsOf('anna@example.se')
  const calls: string[] = []
  // Samma anrop som gränssnittet gör, mot den riktiga rutten med Annas session
  const routeFetcher = (cookie: string) => async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url}`)
    const leadId = url.split('/').pop()!
    return leadItem.DELETE(request(url, { method: 'DELETE', cookie }), params(leadId))
  }

  // Fel: serverfel, nätverksfel och utloggad – leadet finns kvar
  for (const [fetcher, pattern] of [
    [async () => ({ ok: false, status: 503 }), /kunde inte tas bort just nu/],
    [async () => { throw new Error('nätverksfel') }, /internetanslutningen/],
    [routeFetcher(''), /logga in igen/],
  ] as const) {
    assert.match(await deleteSavedLead(id, fetcher) ?? '', pattern)
  }
  // Ett annat konto kan inte ta bort det (404 räknas i gränssnittet som redan borttaget, men inget raderas)
  await deleteSavedLead(id, routeFetcher(bertil))
  assert.ok((await (await leads.GET(request('/api/leads', { cookie: anna }))).json()).leads.some((l: { id: string }) => l.id === id), 'leadet finns kvar')

  calls.length = 0
  assert.equal(await deleteSavedLead(id, routeFetcher(anna)), null)
  assert.deepEqual(calls, [`DELETE /api/leads/${id}`], 'exakt ett DELETE-anrop')
  assert.ok(!(await (await leads.GET(request('/api/leads', { cookie: anna }))).json()).leads.some((l: { id: string }) => l.id === id))
  assert.equal((await (await stats.GET(request('/api/stats', { cookie: anna }))).json()).savedLeads, savedBefore - 1)
  assert.equal(await creditsOf('anna@example.se'), creditsBefore, 'borttagning påverkar inte krediterna')
})

test('pipeline: tydlig Ta bort-knapp och tillgänglig bekräftelsedialog med företagets namn', () => {
  const props = { idPrefix: 'delete-lead', title: 'Ta bort leadet?', confirmLabel: 'Ta bort', busyLabel: 'Tar bort…',
    message: 'Bageri Exempel AB tas bort från din pipeline och statistik.', busy: false, error: null, onConfirm: () => {}, onCancel: () => {} }
  const html = renderToStaticMarkup(createElement(ConfirmDeleteDialog, props))
  assert.match(html, /role="alertdialog"/)
  assert.match(html, /aria-modal="true"/)
  assert.match(html, /aria-labelledby="delete-lead-title"/)
  assert.match(html, /aria-describedby="delete-lead-desc"/)
  assert.match(html, /id="delete-lead-desc"[^>]*>Bageri Exempel AB tas bort/)
  assert.match(html, />Avbryt<\/button>/)
  assert.match(html, />Ta bort<\/button>/)
  const failed = renderToStaticMarkup(createElement(ConfirmDeleteDialog, { ...props, error: 'Leadet kunde inte tas bort just nu.' }))
  assert.match(failed, /role="alert"[^>]*>Leadet kunde inte tas bort just nu\.</)
  const busy = renderToStaticMarkup(createElement(ConfirmDeleteDialog, { ...props, busy: true }))
  assert.equal((busy.match(/<button[^>]*disabled/g) ?? []).length, 2)
  assert.match(busy, /Tar bort…/)

  // Pipelinen: knappen öppnar bara dialogen; DELETE går via bekräftelsen, och dialogen visar företagets namn
  const view = readFileSync(path.join(PROJECT_ROOT, 'components/outreach/PipelineView.tsx'), 'utf8')
  assert.doesNotMatch(view, /method: 'DELETE'/, 'ingen direkt borttagning')
  assert.match(view, /onClick=\{\(\) => \{ setRemoveError\(null\); setPendingRemove\(lead\) \}\}/)
  assert.match(view, /aria-label=\{`Ta bort \$\{lead\.name\}`\}/)
  assert.match(view, /border border-red-200[^"]*text-red-700/)
  assert.match(view, /\{pendingRemove\.name\}<\/span> tas bort/)
  assert.match(view, /onConfirm=\{\(\) => void confirmRemove\(\)\}/)
})

test('pipeline: filter på status och uppföljning, datumsortering med leads utan datum sist och lokalt datum', () => {
  assert.equal(localToday(new Date(2026, 0, 5, 23, 30)), '2026-01-05', 'lokal dag, ingen UTC-förskjutning')
  const today = '2026-11-20'
  assert.equal(followUpState('2026-11-19', today), 'forsenade')
  assert.equal(followUpState('2026-11-20', today), 'idag')
  assert.equal(followUpState('2026-12-01', today), 'kommande')
  assert.equal(followUpState(null, today), 'utan_datum')
  const lead = (id: string, status: string, next_follow_up: string | null) => ({ id, status, next_follow_up }) as LeadContact
  const list = [lead('a', 'ny', null), lead('b', 'kontaktad', '2026-12-01'), lead('c', 'ny', '2026-11-01'), lead('d', 'ny', '2026-11-20')]
  const ids = (o: Parameters<typeof filterPipeline>[1]) => filterPipeline(list, o, today).map(l => l.id).join('')
  assert.equal(ids({ status: 'alla', followUp: 'alla', sort: 'standard' }), 'abcd', 'standard: oförändrad ordning')
  assert.equal(ids({ status: 'alla', followUp: 'alla', sort: 'tidigast' }), 'cdba')
  assert.equal(ids({ status: 'alla', followUp: 'alla', sort: 'senast' }), 'bdca', 'utan datum sist även här')
  assert.equal(ids({ status: 'ny', followUp: 'alla', sort: 'tidigast' }), 'cda')
  assert.equal(ids({ status: 'ny', followUp: 'forsenade', sort: 'standard' }), 'c')
  assert.equal(ids({ status: 'alla', followUp: 'utan_datum', sort: 'senast' }), 'a')
})

test('pipeline: borttaget lead visas direkt som ej sparat i Hitta leads; sökresultaten ligger kvar', () => {
  // Sparade lead-id i Hitta leads är sökresultatens id, som sparas som place_id
  const saved = new Set(['scb:1001', 'scb:1002'])
  const after = withoutSavedLead(saved, 'scb:1001')
  assert.deepEqual(Array.from(after), ['scb:1002'])
  assert.deepEqual(Array.from(saved), ['scb:1001', 'scb:1002'], 'nytt Set – React ser ändringen')
  assert.deepEqual(Array.from(withoutSavedLead(saved, null)), ['scb:1001', 'scb:1002'], 'manuellt sparat lead utan place_id påverkar inget')

  const lead = { id: 'scb:1001', name: 'Bageri AB', address: '', phone: '', website: '', email: null, rating: null, reviewCount: null,
    googleMapsUrl: '', source: 'SCB', distanceKm: null, isBestMatch: false, matchReason: null, sourceId: 'scb' as const, contactStatus: 'loaded' as const }
  const card = (ids: Set<string>) => renderToStaticMarkup(createElement(LeadCard, { lead, onSelect: () => {}, onSave: () => {}, saved: ids.has(lead.id) }))
  assert.match(card(saved), />Sparad</)
  assert.match(card(after), />Spara lead</)

  // Kopplingen: pipelinen meddelar borttagningen först efter lyckad radering; sidan uppdaterar bara sparat-läget
  const view = readFileSync(path.join(PROJECT_ROOT, 'components/outreach/PipelineView.tsx'), 'utf8')
  const confirm = view.slice(view.indexOf('const confirmRemove'), view.indexOf('if (loading)'))
  assert.ok(confirm.indexOf('onRemoved?.(removed)') > confirm.indexOf('if (failure)'), 'inte vid fel')
  const tab = readFileSync(path.join(PROJECT_ROOT, 'components/outreach/OutreachTab.tsx'), 'utf8')
  assert.equal((tab.match(/<PipelineView onRemoved=\{onLeadRemoved\} onCreateEmail=\{onCreateEmail\} \/>/g) ?? []).length, 2)
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  const handler = page.slice(page.indexOf('onLeadRemoved={removed =>'), page.indexOf('onLeadRemoved={removed =>') + 400)
  assert.match(handler, /setSavedLeadIds\(prev => withoutSavedLead\(prev, removed\.place_id\)\)/)
  assert.doesNotMatch(handler, /setLeadResults|setSearchHistory|setCurrentSearchId/, 'sökresultat och sökhistorik lämnas orörda')
})

test('när ett konto raderas försvinner även dess sparade leads och historik', async () => {
  const cookie = await createVerifiedUser(authRoute, 'raderas@example.se')
  await leads.POST(request('/api/leads', { body: { name: 'Kafé Radera' }, cookie }))
  await generate(request('/api/generate-email', { body: EMAIL_BODY, cookie }))
  await db.query(`DELETE FROM users WHERE email = 'raderas@example.se'`)
  const { rows } = await db.query<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM lead_contacts WHERE name = 'Kafé Radera') + (SELECT COUNT(*) FROM email_generations g
       WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = g.user_id)) AS n`
  )
  assert.equal(Number(rows[0].n), 0)
  await assert.rejects(db.query(`INSERT INTO lead_contacts (user_id, name, email) VALUES ('finns-inte', 'X', '')`))
})

// ─── Glömt lösenord ────────────────────────────────────────────────────────

const signIn = (email: string, password: string) =>
  authRoute.POST(request('/api/auth/sign-in/email', { body: { email, password } }))

test('glömt lösenord: svarar likadant för okänd adress och skickar inget mejl', async () => {
  const before = sentEmails.length
  const res = await authRoute.POST(request('/api/auth/request-password-reset', {
    body: { email: 'finns-inte@example.se', redirectTo: '/aterstall-losenord' },
  }))
  assert.equal(res.status, 200)
  await new Promise(r => setTimeout(r, 100))
  assert.equal(sentEmails.length, before)
})

test('glömt lösenord: svensk länk via mejl, nytt lösenord fungerar, gamla inloggningar avslutas', async () => {
  const oldSession = cookiesFrom(await signIn('bertil@example.se', 'säkert-lösenord-123'))
  assert.equal((await history.GET(request('/api/history', { cookie: oldSession }))).status, 200)

  await authRoute.POST(request('/api/auth/request-password-reset', {
    body: { email: 'bertil@example.se', redirectTo: '/aterstall-losenord' },
  }))
  const mail = sentEmails.filter(m => m.to === 'bertil@example.se').at(-1)!
  assert.equal(mail.subject, 'Välj ett nytt lösenord för Zoltra Leads')
  const link = new URL(mail.text.match(/https?:\/\/\S+\/api\/auth\/reset-password\/\S+/)![0])

  // Länken leder till sidan för nytt lösenord med token
  const redirect = await authRoute.GET(request(link.pathname + link.search))
  const target = new URL(redirect.headers.get('location')!, 'http://localhost:3000')
  assert.equal(target.pathname, '/aterstall-losenord')
  const token = target.searchParams.get('token')!
  assert.ok(token)

  const reset = await authRoute.POST(request('/api/auth/reset-password', { body: { newPassword: 'helt-nytt-lösen-456', token } }))
  assert.equal(reset.status, 200)

  assert.equal((await history.GET(request('/api/history', { cookie: oldSession }))).status, 401, 'gamla inloggningar avslutas')
  assert.equal((await signIn('bertil@example.se', 'säkert-lösenord-123')).status, 401)
  assert.equal((await signIn('bertil@example.se', 'helt-nytt-lösen-456')).status, 200)

  const reused = await authRoute.POST(request('/api/auth/reset-password', { body: { newPassword: 'tredje-lösen-789', token } }))
  assert.notEqual(reused.status, 200, 'länken kan bara användas en gång')
})

// ─── Personlig licens ──────────────────────────────────────────────────────

test('personlig licens: högst 2 samtidiga inloggningar – den äldsta loggas ut', async () => {
  await createVerifiedUser(authRoute, 'licens@example.se')
  const sessions: string[] = []
  for (let i = 0; i < 3; i++) sessions.push(cookiesFrom(await signIn('licens@example.se', 'säkert-lösenord-123')))
  const status = async (cookie: string) => (await history.GET(request('/api/history', { cookie }))).status
  assert.equal(await status(sessions[0]), 401)
  assert.equal(await status(sessions[1]), 200)
  assert.equal(await status(sessions[2]), 200)
  const { rows } = await db.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM sessions s JOIN users u ON u.id = s."userId" WHERE u.email = 'licens@example.se'`
  )
  assert.equal(rows[0].n, 2)
})

test('utloggning kräver bekräftelse: dialog med Avbryt och Logga ut, neutral knapp, fokus på Avbryt', () => {
  const props = { busy: false, error: null, onConfirm: () => {}, onCancel: () => {} }
  const html = renderToStaticMarkup(createElement(ConfirmSignOutDialog, props))
  assert.match(html, /role="alertdialog"/)
  assert.match(html, /aria-modal="true"/)
  assert.match(html, /aria-labelledby="sign-out-title"/)
  assert.match(html, /id="sign-out-title"[^>]*>Vill du logga ut\?</)
  assert.match(html, /id="sign-out-desc"[^>]*>Du kommer att behöva logga in igen för att fortsätta använda Zoltra Leads\.</)
  // Avbryt först (och får fokus via autoFocus), sedan Logga ut
  assert.match(html, /<button[^>]*>Avbryt<\/button><button[^>]*>Logga ut<\/button>/)
  assert.ok(!/bg-red-600/.test(html), 'utloggning är inte en radering')
  assert.match(html, /bg-slate-900/)
  const busy = renderToStaticMarkup(createElement(ConfirmSignOutDialog, { ...props, busy: true }))
  assert.equal((busy.match(/<button[^>]*disabled/g) ?? []).length, 2)
  assert.match(busy, /Loggar ut…/)
  assert.match(renderToStaticMarkup(createElement(ConfirmSignOutDialog, { ...props, error: 'Utloggningen misslyckades. Försök igen.' })), /role="alert"[^>]*>Utloggningen misslyckades/)
  // Raderingsdialogerna behåller sin röda knapp
  assert.match(renderToStaticMarkup(createElement(ConfirmDeleteDialog, { idPrefix: 'x', title: 'Radera?', message: 'm', confirmLabel: 'Radera', busyLabel: 'Raderar…', ...props })), /bg-red-600/)

  // Båda "Logga ut"-knapparna (dator och mobil) öppnar bara dialogen; utloggningen sker via bekräftelsen
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  assert.doesNotMatch(page, /onClick=\{handleSignOut\}/, 'ingen direkt utloggning')
  assert.equal((page.match(/onClick=\{\(\) => \{ setSignOutError\(null\); setSignOutOpen\(true\) \}\}/g) ?? []).length, 2)
  assert.match(page, /<ConfirmSignOutDialog busy=\{signingOut\}/)
  assert.match(page, /onConfirm=\{\(\) => void confirmSignOut\(\)\} onCancel=\{\(\) => setSignOutOpen\(false\)\}/)
  assert.match(page, /const confirmSignOut = async \(\) => \{[\s\S]*?await handleSignOut\(\)/)
})
