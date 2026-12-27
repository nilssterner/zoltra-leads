import { fetchCalls, mockFetch, resetFetchCalls } from './setup'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'fs'
import path from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { request, startTestDatabase, load, createVerifiedUser, initSuppressionAnchor, BASE, PROJECT_ROOT, type TestDb } from './helpers'
import { mockScbResponse } from '@/lib/mock/scb'
import type * as PreviewCheck from './suppression-preview.check'
import LeadCard from '@/components/LeadCard'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as ContactRoute from '@/app/api/find-leads/contact/route'
import type * as SearchRoute from '@/app/api/searches/[id]/route'
import type * as LeadsRoute from '@/app/api/leads/route'
import type * as LeadStatusRoute from '@/app/api/leads/[id]/status/route'
import type * as HistoryRoute from '@/app/api/history/route'
import type * as OutboxRoute from '@/app/api/outbox/route'
import type * as ExportRoute from '@/app/api/account/export/route'
import type * as Suppression from '@/lib/leads/suppression'
import type * as Maintenance from '@/lib/maintenance/suppression'
import type * as History from '@/lib/history'
import type * as Scb from '@/lib/leads/scb'
import type * as Db from '@/lib/db'
import type * as WebsiteContact from '@/lib/leads/websiteContact'
import { issueContactGrant } from '@/lib/leads/contactGrant'
import { EXAMPLE_DATA } from '@/lib/exampleData'

// Spärrade kontaktuppgifter efter invändningar mot direktmarknadsföring (lib/leads/suppression.ts).
// Endast fiktiva uppgifter (.example-domäner och testnummer). SCB och webbplatser är mockade – inga externa anrop.

const SCB = 'https://apiafr.scb.se/v1'
const KEY = process.env.ZOLTRA_SUPPRESSION_KEY!
let db: TestDb
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let suppression: typeof Suppression
let maintenance: typeof Maintenance
let scb: typeof Scb
let override: ((path: string) => Response | Promise<Response> | undefined) | null = null
const WEBSITES: Record<string, string> = {}
let anchor: Awaited<ReturnType<typeof initSuppressionAnchor>>

before(async () => {
  const started = await startTestDatabase()
  db = started.db
  stopDb = started.stop
  Object.assign(process.env, { SCB_API_KEY: 'test-scb-nyckel', ZOLTRA_SCB_MIN_INTERVAL_MS: '0', ZOLTRA_LEAD_SOURCE: 'scb', ZOLTRA_SEARCH_HISTORY_UNVERIFIED: '1' })
  authRoute = load('@/app/api/auth/[...all]/route')
  suppression = load('@/lib/leads/suppression')
  maintenance = load('@/lib/maintenance/suppression')
  scb = load('@/lib/leads/scb')
})
after(async () => {
  for (const key of ['SCB_API_KEY', 'ZOLTRA_SCB_MIN_INTERVAL_MS', 'ZOLTRA_SEARCH_HISTORY_UNVERIFIED']) delete process.env[key]
  process.env.ZOLTRA_LEAD_SOURCE = 'google_places'
  mockFetch(null)
  await stopDb()
})
beforeEach(async () => {
  process.env.ZOLTRA_SUPPRESSION_KEY = KEY
  override = null
  resetFetchCalls()
  scb.clearScbCache()
  load<typeof WebsiteContact>('@/lib/leads/websiteContact').clearRobotsCache()
  await db.query('DELETE FROM contact_suppressions')
  await db.query('DELETE FROM suppression_state')
  anchor = await initSuppressionAnchor()
  mockFetch(url => {
    if (WEBSITES[url] !== undefined) return new Response(WEBSITES[url], { headers: { 'content-type': 'text/html' } })
    if (!url.startsWith(SCB)) return undefined
    const p = url.slice(SCB.length)
    return override?.(p) ?? mockScbResponse(p)
  })
})

/** Registrerar en spärr som administratören gör efter en verifierad begäran. */
async function suppress(kind: 'email' | 'phone', value: string, requestRef = 'INV-2026-001') {
  const { pool } = load<typeof Db>('@/lib/db')
  const client = await pool!.connect()
  try {
    return await maintenance.addSuppression(client, { kind, value, requestRef, verifiedBy: 'email_reply' }, { execute: true })
  } finally {
    client.release()
  }
}

async function admin<T>(fn: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const { pool } = load<typeof Db>('@/lib/db')
  const client = await pool!.connect()
  try {
    return await fn(client)
  } finally {
    client.release()
  }
}

const userId = async (email: string) => (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email])).rows[0].id

/** SCB-arbetsställe 1001 med valfri telefon och e-post i registret. */
function scbWorkplace(fields: { tel?: string; epost?: string }) {
  override = p => (p === '/arbetsstallen/1001/full'
    ? mockScbResponse(p).json().then(d => new Response(JSON.stringify({ ...d, ...fields })))
    : undefined)
}

async function lookup(cookie: string, user: string, body: Record<string, unknown> = {}) {
  const contact = load<typeof ContactRoute>('@/app/api/find-leads/contact/route').POST
  scb.clearScbCache()
  load<typeof WebsiteContact>('@/lib/leads/websiteContact').clearRobotsCache()
  const grant = issueContactGrant(await userId(user), ['scb:1001'])
  const res = await contact(request('/api/find-leads/contact', { body: { id: 'scb:1001', grant, ...body }, cookie }))
  return { status: res.status, data: await res.json() }
}

const site = (domain: string, body: string) => { WEBSITES[`https://${domain}/`] = `<h1>Restaurang Hamnen AB</h1><p>Org.nr 556000-0001</p>${body}` }

// ─── Normalisering och hash ────────────────────────────────────────────────

test('telefonnummer i olika svenska format räknas som samma nummer', () => {
  const same = ['+46 515 12 34 56', '0046 515 12 34 56', '0515-12 34 56', '+46 (0)515-12 34 56', '+46 0515 12 34 56', '0515 123456']
  for (const value of same) assert.equal(suppression.normalizeSuppressionPhone(value), '0515123456', value)
  assert.equal(suppression.normalizeSuppressionPhone('070-123 45 67'), '0701234567')
  assert.equal(suppression.normalizeSuppressionPhone('+46701234567'), '0701234567')
  assert.equal(suppression.normalizeSuppressionPhone('+47 22 12 34 56'), '+4722123456')
  for (const invalid of ['12345', '', 'ring oss', '0046', '00000000']) assert.equal(suppression.normalizeSuppressionPhone(invalid), null, invalid)
  const hashes = new Set(same.map(v => suppression.suppressionHash('phone', v)))
  assert.equal(hashes.size, 1)
  assert.notEqual(suppression.suppressionHash('phone', '0515-12 34 57'), Array.from(hashes)[0])
})

test('e-post: gemener, mellanslag och mailto: räknas som samma adress, +taggar gör det inte', () => {
  const h = (v: string) => suppression.suppressionHash('email', v)
  assert.equal(h(' Anna.Svensson@Exempel.example '), h('anna.svensson@exempel.example'))
  assert.equal(h('mailto:anna.svensson@exempel.example'), h('anna.svensson@exempel.example'))
  assert.notEqual(h('anna.svensson+test@exempel.example'), h('anna.svensson@exempel.example'))
  assert.equal(h('inte-en-adress'), null)
  // HMAC med versionsprefix: inget klartextvärde, och resultatet beror på nyckeln
  const hash = h('anna.svensson@exempel.example')!
  assert.match(hash, /^e1:[0-9a-f]{64}$/)
  process.env.ZOLTRA_SUPPRESSION_KEY = 'en-helt-annan-nyckel-som-ar-minst-32-tecken'
  assert.notEqual(h('anna.svensson@exempel.example'), hash)
})

test('saknad eller för kort nyckel: ingen kontroll är möjlig (fail closed), ingen reserv i andra hemligheter', async () => {
  delete process.env.ZOLTRA_SUPPRESSION_KEY
  assert.equal(suppression.suppressionKeyConfigured(), false)
  await assert.rejects(suppression.loadSuppressions([['email', 'a@exempel.example']]), suppression.SuppressionUnavailableError)
  process.env.ZOLTRA_SUPPRESSION_KEY = 'för-kort'
  await assert.rejects(suppression.loadSuppressions([['email', 'a@exempel.example']]), suppression.SuppressionUnavailableError)
  // Utan värden att kontrollera behövs ingen nyckel
  assert.equal((await suppression.loadSuppressions([['email', ''], ['phone', null]])).has('email', ''), false)
  const source = readFileSync(path.join(PROJECT_ROOT, 'lib/leads/suppression.ts'), 'utf8')
  assert.ok(!/BETTER_AUTH_SECRET|ZOLTRA_EMAIL_HASH_KEY/.test(source), 'ingen reservnyckel')
})

// ─── Kontaktuppslaget: SCB och webbplatser ─────────────────────────────────

test('spärrad e-post från SCB lämnas inte ut; telefon och företaget visas som vanligt', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sparr-scb@example.se')
  scbWorkplace({ tel: '031-100 10 01', epost: 'anna.svensson@hamnen.example' })
  const before = await lookup(cookie, 'sparr-scb@example.se')
  assert.equal(before.data.email.value, 'anna.svensson@hamnen.example')

  await suppress('email', 'Anna.Svensson@hamnen.example')
  resetFetchCalls()
  const { status, data } = await lookup(cookie, 'sparr-scb@example.se')
  assert.equal(status, 200)
  assert.equal(data.contactStatus, 'loaded')
  assert.deepEqual(data.email, { value: null, status: 'suppressed' })
  assert.equal(data.phone.value, '031-100 10 01', 'telefonen påverkas inte')
  assert.ok(!JSON.stringify(data).includes('anna.svensson'))
  // Den spärrade adressen används inte heller för att hitta webbplatsen (ingen hämtning av hamnen.example)
  assert.ok(!fetchCalls.some(u => u.includes('hamnen.example')), 'domänen från den spärrade adressen används inte')
})

test('spärrat telefonnummer i ett annat format lämnas inte ut; e-posten visas', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sparr-tel@example.se')
  scbWorkplace({ tel: '0515-12 34 56', epost: 'info@hamnen.example' })
  await suppress('phone', '+46 515 12 34 56')
  const { data } = await lookup(cookie, 'sparr-tel@example.se')
  assert.deepEqual(data.phone, { value: null, status: 'suppressed' })
  assert.equal(data.email.value, 'info@hamnen.example')
  assert.ok(!/12 34 56|123456/.test(JSON.stringify(data)))
})

test('spärrad e-post på webbplatsen hoppas över; företagets andra adress kan användas', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sparr-webb@example.se')
  // Funktionsadress hos SCB; webbplatsen (domänen från SCB-adressen) har en allmän adress och en bokningsadress
  site('hamnen.example', '<a href="mailto:info@hamnen.example">Info</a> <a href="mailto:bokning@hamnen.example">Boka</a>')
  scbWorkplace({ tel: '031-100 10 01', epost: 'faktura@hamnen.example' })
  const before = await lookup(cookie, 'sparr-webb@example.se')
  assert.equal(before.data.email.value, 'info@hamnen.example', 'utan spärr: allmän adress från webbplatsen ersätter funktionsadressen')
  assert.equal(before.data.email.registeredValue, 'faktura@hamnen.example')

  await suppress('email', 'info@hamnen.example')
  const { data } = await lookup(cookie, 'sparr-webb@example.se')
  assert.ok(!JSON.stringify(data).includes('info@hamnen.example'), 'den spärrade webbplatsadressen visas inte')
  // bokning@ är ingen allmän adress, så SCB:s registrerade adress behålls (som utan webbplatsen)
  assert.deepEqual(data.email, { value: 'faktura@hamnen.example', status: 'verified', source: 'scb', scope: 'workplace' })
})

test('spärrad funktionsadress hos SCB: visas varken som värde eller som registeredValue', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sparr-reg@example.se')
  site('hamnen.example', '<a href="mailto:info@hamnen.example">Info</a>')
  scbWorkplace({ tel: '031-100 10 01', epost: 'faktura@hamnen.example' })
  await suppress('email', 'faktura@hamnen.example')
  const { data } = await lookup(cookie, 'sparr-reg@example.se')
  assert.ok(!JSON.stringify(data).includes('faktura@'), 'varken som värde eller som registeredValue')
  assert.deepEqual(data.email, { value: null, status: 'suppressed' })
  assert.equal(data.phone.value, '031-100 10 01')
})

test('spärrat telefonnummer på webbplatsen fylls inte i', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sparr-webbtel@example.se')
  site('hamnen.example', '<a href="tel:+46 31 123 45 67">Ring</a> <a href="mailto:info@hamnen.example">Info</a>')
  scbWorkplace({ tel: '', epost: 'info@hamnen.example' })
  const before = await lookup(cookie, 'sparr-webbtel@example.se')
  assert.equal(before.data.phone.source, 'website', 'utan spärr: numret från webbplatsen')
  await suppress('phone', '031-123 45 67')
  const { data } = await lookup(cookie, 'sparr-webbtel@example.se')
  assert.equal(data.phone.value, null)
  assert.ok(!/123 45 67|1234567/.test(JSON.stringify(data)))
  assert.equal(data.email.value, 'info@hamnen.example', 'e-posten påverkas inte')
})

test('kontaktuppslaget sparar bara filtrerade uppgifter i sökhistoriken', async () => {
  const email = 'sparr-spara@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const { rows: [search] } = await db.query<{ id: string }>(
    `INSERT INTO lead_searches (user_id, source, params, results) VALUES ($1, 'scb', '{}', '[{"id":"scb:1001","name":"Restaurang Hamnen AB"}]') RETURNING id`, [await userId(email)])
  scbWorkplace({ tel: '031-100 10 01', epost: 'anna.svensson@hamnen.example' })
  await suppress('email', 'anna.svensson@hamnen.example')
  await lookup(cookie, email, { searchId: search.id })
  const { rows: [row] } = await db.query<{ contacts: unknown }>('SELECT contacts FROM lead_searches WHERE id = $1', [search.id])
  const stored = JSON.stringify(row.contacts)
  assert.ok(stored.includes('031-100 10 01') && !stored.includes('anna.svensson'))
})

test('saknad nyckel: inget SCB-anrop och inga kontaktuppgifter (503)', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sparr-nyckel@example.se')
  delete process.env.ZOLTRA_SUPPRESSION_KEY
  const { status, data } = await lookup(cookie, 'sparr-nyckel@example.se')
  assert.equal(status, 503)
  assert.equal(data.reason, 'temporary')
  assert.ok(!data.phone && !data.email)
  assert.ok(!fetchCalls.some(u => u.includes('/arbetsstallen/')), 'inget SCB-anrop')
})

test('databasfel i spärrlistan: inga kontaktuppgifter (503) och inget sparas', async () => {
  const cookie = await createVerifiedUser(authRoute, 'sparr-dbfel@example.se')
  scbWorkplace({ tel: '031-100 10 01', epost: 'info@hamnen.example' })
  await db.exec('ALTER TABLE contact_suppressions RENAME TO contact_suppressions_tmp')
  try {
    const { status, data } = await lookup(cookie, 'sparr-dbfel@example.se')
    assert.equal(status, 503)
    assert.ok(!JSON.stringify(data).includes('031-100') && !JSON.stringify(data).includes('info@'))
  } finally {
    await db.exec('ALTER TABLE contact_suppressions_tmp RENAME TO contact_suppressions')
  }
})

// ─── Sökhistorik och export ────────────────────────────────────────────────

/** En sökning som sparades INNAN spärren lades in, med två leads och deras kontaktuppgifter. */
/** Verifierad, aktuell och ospärrad SCB-status (lib/leads/scbChecks.ts), så att testerna prövar GDPR-maskningen */
async function scbChecked(...cfarNrs: number[]) {
  for (const n of cfarNrs) {
    await db.query(`INSERT INTO scb_workplace_checks (cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at) VALUES ($1, 1, 1, 1, 'verified', now())
      ON CONFLICT (cfar_nr) DO UPDATE SET reklam_code = 1, telefon_code = 1, epost_code = 1, status = 'verified', checked_at = now()`, [n])
  }
}

async function oldSearch(email: string) {
  await scbChecked(1001, 1002)
  const contacts = {
    'scb:1001': { contactStatus: 'loaded', phone: { value: '0515-12 34 56', status: 'verified', source: 'scb', scope: 'workplace' },
      email: { value: 'info@hamnen.example', status: 'verified', source: 'website', scope: 'company', registeredValue: 'anna.svensson@hamnen.example' } },
    'scb:1002': { contactStatus: 'loaded', phone: { value: '031-200 20 02', status: 'verified', source: 'scb' },
      email: { value: 'kontakt@kvarnen.example', status: 'verified', source: 'scb' } },
  }
  const results = [{ id: 'scb:1001', name: 'Restaurang Hamnen AB', address: 'Hamngatan 1' }, { id: 'scb:1002', name: 'Café Kvarnen', address: 'Kvarngatan 2' }]
  const { rows: [row] } = await db.query<{ id: string }>(
    `INSERT INTO lead_searches (user_id, source, params, message, results, contacts) VALUES ($1, 'scb', '{}', 'Hittade 2', $2, $3) RETURNING id`,
    [await userId(email), JSON.stringify(results), JSON.stringify(contacts)])
  return row.id
}

test('gammal sökning i sökhistoriken: spärrade uppgifter döljs, övriga leads och företagsuppgifter visas', async () => {
  const email = 'sparr-historik@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const id = await oldSearch(email)
  const route = load<typeof SearchRoute>('@/app/api/searches/[id]/route')
  // Spärren läggs in direkt i listan – utan administratörens rensning – så att läsfiltret prövas. Raderna tas sedan in
  // i ankaret (adopt), som när en spärr har kontrollerats manuellt.
  await db.query(`INSERT INTO contact_suppressions (value_hash, kind, request_ref, verified_by) VALUES ($1, 'phone', 'INV-2026-002', 'sms_code'), ($2, 'email', 'INV-2026-002', 'email_reply')`,
    [suppression.suppressionHash('phone', '+46515123456'), suppression.suppressionHash('email', 'anna.svensson@hamnen.example')])
  await admin(client => maintenance.adoptSuppressions(client, { requestRef: 'INV-2026-002' }))

  const data = await (await route.GET(request(`/api/searches/${id}`, { cookie }), { params: Promise.resolve({ id }) })).json()
  assert.equal(data.contactsHidden, undefined)
  assert.deepEqual(data.contacts['scb:1001'].phone, { value: null, status: 'suppressed' })
  assert.deepEqual(data.contacts['scb:1001'].email, { value: 'info@hamnen.example', status: 'verified', source: 'website', scope: 'company' })
  assert.equal(data.contacts['scb:1002'].phone.value, '031-200 20 02')
  assert.equal(data.results.length, 2)
  assert.ok(!/anna\.svensson|12 34 56/.test(JSON.stringify(data)))

  // Saknad nyckel: sökningen öppnas, men utan sparade kontaktuppgifter
  delete process.env.ZOLTRA_SUPPRESSION_KEY
  const hidden = await (await route.GET(request(`/api/searches/${id}`, { cookie }), { params: Promise.resolve({ id }) })).json()
  assert.equal(hidden.contactsHidden, true)
  assert.deepEqual(hidden.contacts, {})
  assert.equal(hidden.results[0].name, 'Restaurang Hamnen AB')
})

test('administratörens spärr rensar Zoltras sökhistorik men ändrar inte kundernas sparade leads', async () => {
  const email = 'sparr-admin@example.se'
  await createVerifiedUser(authRoute, email)
  // Spärren gäller alla konton: kopior från tidigare tester tas bort så att antalen gäller bara detta test
  for (const table of ['lead_searches', 'lead_contacts', 'email_generations', 'outbox']) await db.query(`DELETE FROM ${table}`)
  const id = await oldSearch(email)
  const uid = await userId(email)
  await db.query(`INSERT INTO lead_contacts (user_id, name, email, phone, notes, place_id, source) VALUES ($1, 'Restaurang Hamnen AB', 'info@hamnen.example', '0515-12 34 56', 'Ring efter lunch', 'scb:1001', 'scb')`, [uid])
  await db.query(`INSERT INTO email_generations (user_id, form_data, result) VALUES ($1, $2, '{}')`, [uid, JSON.stringify({ ...EXAMPLE_DATA, prospectEmail: 'info@hamnen.example' })])

  const { pool } = load<typeof Db>('@/lib/db')
  const client = await pool!.connect()
  try {
    // Ogiltig begäran avvisas
    await assert.rejects(maintenance.addSuppression(client, { kind: 'phone', value: '0515-12 34 56', requestRef: 'okänt', verifiedBy: 'sms_code' }, { execute: true }), /Ärendereferensen/)
    await assert.rejects(maintenance.addSuppression(client, { kind: 'phone', value: '0515-12 34 56', requestRef: 'INV-2026-003', verifiedBy: 'gissat' as never }, { execute: true }), /Verifieringssättet/)
    await assert.rejects(maintenance.addSuppression(client, { kind: 'phone', value: '123', requestRef: 'INV-2026-003', verifiedBy: 'sms_code' }, { execute: true }), /kunde inte tolkas/)
    // Torrkörning ändrar ingenting
    const dry = await maintenance.addSuppression(client, { kind: 'phone', value: '+46 515 12 34 56', requestRef: 'INV-2026-003', verifiedBy: 'sms_code' }, { execute: false })
    assert.deepEqual(dry, { added: true, searchHistoryRows: 1, customerCopies: { savedLeads: 1, emailHistory: 0, outbox: 0, followUps: 0, accounts: 1 } })
    assert.equal((await db.query('SELECT 1 FROM contact_suppressions')).rows.length, 0)

    const phone = await maintenance.addSuppression(client, { kind: 'phone', value: '+46 515 12 34 56', requestRef: 'INV-2026-003', verifiedBy: 'sms_code' }, { execute: true })
    assert.equal(phone.added, true)
    assert.equal(phone.searchHistoryRows, 1)
    const mail = await maintenance.addSuppression(client, { kind: 'email', value: 'info@hamnen.example', requestRef: 'INV-2026-004', verifiedBy: 'email_reply' }, { execute: true })
    assert.deepEqual(mail.customerCopies, { savedLeads: 1, emailHistory: 1, outbox: 0, followUps: 0, accounts: 1 })
    // Samma spärr igen: ingen dubblett
    assert.equal((await maintenance.addSuppression(client, { kind: 'email', value: 'INFO@hamnen.example', requestRef: 'INV-2026-005', verifiedBy: 'email_reply' }, { execute: true })).added, false)
  } finally {
    client.release()
  }

  // Spärrlistan innehåller bara hashar och ärendereferenser
  const { rows: list } = await db.query<Record<string, string>>('SELECT * FROM contact_suppressions ORDER BY request_ref')
  assert.deepEqual(list.map(r => [r.kind, r.request_ref, r.verified_by]), [['phone', 'INV-2026-003', 'sms_code'], ['email', 'INV-2026-004', 'email_reply']])
  assert.ok(!/hamnen|0515|515123/.test(JSON.stringify(list)))
  // Zoltras kopia i sökhistoriken är rensad; den andra leadens uppgifter finns kvar
  const { rows: [search] } = await db.query<{ contacts: Record<string, { phone: unknown; email: unknown }> }>('SELECT contacts FROM lead_searches WHERE id = $1', [id])
  assert.deepEqual(search.contacts['scb:1001'].phone, { value: null, status: 'suppressed' })
  assert.deepEqual(search.contacts['scb:1001'].email, { value: null, status: 'suppressed' })
  assert.ok(JSON.stringify(search.contacts['scb:1002']).includes('kontakt@kvarnen.example'))
  // Kundens sparade lead och anteckning ändras inte i databasen (döljs vid läsning)
  const { rows: [saved] } = await db.query<{ email: string; phone: string; notes: string }>('SELECT email, phone, notes FROM lead_contacts WHERE user_id = $1', [uid])
  assert.deepEqual(saved, { email: 'info@hamnen.example', phone: '0515-12 34 56', notes: 'Ring efter lunch' })
})

test('SCB-spärrstatus per kanal och okända koder; GDPR-spärren har företräde även när SCB tillåter', async () => {
  const email = 'scb-kanal@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const uid = await userId(email)
  // Isolerade testdata: egna arbetsställen (3001–3006) och fiktiva kontaktuppgifter
  const lead = (n: number) => db.query(`INSERT INTO lead_contacts (user_id, name, email, phone, place_id, source) VALUES ($1, $2, $3, $4, $5, 'scb')`,
    [uid, `Kanal ${n}`, `kontakt${n}@kanal.example`, `031-300 30 0${n % 10}`, `scb:${n}`])
  const check = (n: number, r: number, t: number, e: number, age = '1 day') => db.query(
    `INSERT INTO scb_workplace_checks (cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at) VALUES ($1, $2, $3, $4, 'verified', now() - $5::interval)`,
    [n, r, t, e, age])
  await db.query('DELETE FROM scb_workplace_checks WHERE cfar_nr BETWEEN 3001 AND 3006')
  for (const n of [3001, 3002, 3003, 3004, 3005, 3006]) await lead(n)
  await check(3001, 1, 2, 1)          // telefonkod 2 (telemarketing): bara telefon döljs
  await check(3002, 1, 1, 2)          // e-postkod 2: bara e-post döljs
  await check(3003, 7, 1, 1)          // okänd reklamkod: allt döljs
  await check(3004, 1, 9, 1)          // okänd telefonkod: telefon döljs
  await check(3005, 1, 1, 1, '15 days') // utgången kontroll: allt döljs
  await check(3006, 1, 1, 1)          // SCB tillåter, men e-postadressen har en GDPR-spärr
  await suppress('email', 'kontakt3006@kanal.example', 'INV-2026-3006')

  const leads = load<typeof LeadsRoute>('@/app/api/leads/route')
  const body = await (await leads.GET(request('/api/leads', { cookie }))).json() as { leads: { name: string; email: string; phone: string; suppressed?: string[]; scb_check?: { reason: string; hidden: string[] } }[] }
  const got = Object.fromEntries(body.leads.map(l => [l.name, { email: l.email, phone: l.phone, suppressed: l.suppressed ?? [], scb: l.scb_check ?? null }]))
  assert.deepEqual(got['Kanal 3001'], { email: 'kontakt3001@kanal.example', phone: '', suppressed: [], scb: { reason: 'channel', hidden: ['phone'] } })
  assert.deepEqual(got['Kanal 3002'], { email: '', phone: '031-300 30 02', suppressed: [], scb: { reason: 'channel', hidden: ['email'] } })
  assert.deepEqual(got['Kanal 3003'], { email: '', phone: '', suppressed: [], scb: { reason: 'advertising', hidden: ['phone', 'email'] } })
  assert.deepEqual(got['Kanal 3004'], { email: 'kontakt3004@kanal.example', phone: '', suppressed: [], scb: { reason: 'channel', hidden: ['phone'] } })
  assert.deepEqual(got['Kanal 3005'], { email: '', phone: '', suppressed: [], scb: { reason: 'unverified', hidden: ['phone', 'email'] } })
  // GDPR först: e-posten döljs som invändning (suppressed), telefonen visas eftersom SCB tillåter den
  assert.deepEqual(got['Kanal 3006'], { email: '', phone: '031-300 30 06', suppressed: ['email'], scb: null })
  assert.ok(!JSON.stringify(body).includes('kontakt3006@kanal.example'))
})

test('export: spärrade uppgifter ingår inte i sökhistorik, sparade leads, mejlhistorik eller utkorg', async () => {
  const email = 'sparr-export@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const uid = await userId(email)
  await oldSearch(email)
  await db.query(`INSERT INTO lead_contacts (user_id, name, email, phone, notes, place_id, source) VALUES ($1, 'Café Kvarnen', 'anna.svensson@hamnen.example', '031-200 20 02', 'Anteckning', 'scb:1002', 'scb')`, [uid])
  await db.query(`INSERT INTO email_generations (user_id, form_data, result) VALUES ($1, $2, '{}')`, [uid, JSON.stringify({ ...EXAMPLE_DATA, prospectEmail: 'anna.svensson@hamnen.example' })])
  await db.query(`INSERT INTO outbox (user_id, lead_email, lead_name, subject, body) VALUES ($1, 'anna.svensson@hamnen.example', 'Hamnen', 'Ämne', 'Text')`, [uid])
  await suppress('email', 'anna.svensson@hamnen.example')

  const exportRoute = load<typeof ExportRoute>('@/app/api/account/export/route')
  // Testet gäller maskningen av spärrade uppgifter: SCB-leadets registeruppgifter exporteras här med exporträtt
  // påslagen (standard är av tills SCB godkänt export, se tests/scb.test.ts)
  const scbPolicy = (require('@/lib/leads/sources') as typeof import('@/lib/leads/sources')).SOURCE_POLICIES.scb
  scbPolicy.export = true
  const res = await exportRoute.POST(request('/api/account/export', { body: { password: 'säkert-lösenord-123' }, cookie }))
  scbPolicy.export = false
  assert.equal(res.status, 200)
  const text = await res.text()
  assert.ok(!text.includes('anna.svensson'), 'den spärrade adressen finns inte någonstans i exporten')
  const data = JSON.parse(text)
  assert.equal(data.savedLeads[0].phone, '031-200 20 02', 'övriga uppgifter i det sparade leadet finns kvar')
  assert.equal(data.savedLeads[0].notes, 'Anteckning')
  assert.deepEqual(data.savedLeads[0].suppressed, ['email'])
  assert.ok(text.includes('kontakt@kvarnen.example') && text.includes('info@hamnen.example'), 'andra adresser exporteras')

  // Spärrlistan kan inte kontrolleras: exporten avbryts hellre än att vara ofullständig
  delete process.env.ZOLTRA_SUPPRESSION_KEY
  const failed = await exportRoute.POST(request('/api/account/export', { body: { password: 'säkert-lösenord-123' }, cookie }))
  assert.equal(failed.status, 503)
})

// ─── Sparade leads, mejlhistorik och utkorg ────────────────────────────────

test('sparade leads: spärrad uppgift döljs vid läsning och statusändring, anteckningar och företaget visas', async () => {
  const email = 'sparr-pipeline@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const uid = await userId(email)
  const { rows: [lead] } = await db.query<{ id: string }>(
    `INSERT INTO lead_contacts (user_id, name, email, phone, notes, address, place_id, source) VALUES ($1, 'Restaurang Hamnen AB', 'anna.svensson@hamnen.example', '0515-12 34 56', 'Vill ha offert', 'Hamngatan 1', 'scb:1001', 'scb') RETURNING id`, [uid])
  await suppress('email', 'anna.svensson@hamnen.example')
  const leads = load<typeof LeadsRoute>('@/app/api/leads/route')
  const data = await (await leads.GET(request('/api/leads', { cookie }))).json()
  assert.equal(data.leads.length, 1)
  assert.equal(data.leads[0].email, '')
  assert.deepEqual(data.leads[0].suppressed, ['email'])
  assert.equal(data.leads[0].phone, '0515-12 34 56')
  assert.equal(data.leads[0].notes, 'Vill ha offert')
  assert.equal(data.leads[0].name, 'Restaurang Hamnen AB')

  const status = load<typeof LeadStatusRoute>('@/app/api/leads/[id]/status/route')
  const updated = await (await status.PUT(request(`/api/leads/${lead.id}/status`, { method: 'PUT', body: { status: 'kontaktad' }, cookie }), { params: Promise.resolve({ id: lead.id }) })).json()
  assert.equal(updated.lead.status, 'kontaktad')
  assert.equal(updated.lead.email, '')
  // Raden i databasen ändras inte (permanent radering kräver beslut om ansvarsfördelning)
  assert.equal((await db.query<{ email: string }>('SELECT email FROM lead_contacts WHERE id = $1', [lead.id])).rows[0].email, 'anna.svensson@hamnen.example')

  // Spärrlistan kan inte kontrolleras: inga kontaktuppgifter visas, men pipelinen fungerar
  delete process.env.ZOLTRA_SUPPRESSION_KEY
  const hidden = await (await leads.GET(request('/api/leads', { cookie }))).json()
  assert.equal(hidden.contactsHidden, true)
  assert.equal(hidden.leads[0].email, '')
  assert.equal(hidden.leads[0].phone, '')
  assert.equal(hidden.leads[0].notes, 'Vill ha offert')
})

test('spärrade uppgifter kan inte sparas på nytt; leadet och övriga uppgifter sparas', async () => {
  const email = 'sparr-spara-lead@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  await suppress('phone', '0515-12 34 56')
  await suppress('email', 'anna.svensson@hamnen.example', 'INV-2026-006')
  const leads = load<typeof LeadsRoute>('@/app/api/leads/route')
  const res = await leads.POST(request('/api/leads', { body: {
    name: 'Restaurang Hamnen AB', email: 'Anna.Svensson@hamnen.example', phone: '+46 515 12 34 56', website: 'https://hamnen.example', address: 'Hamngatan 1', placeId: 'scb:1001', source: 'scb',
  }, cookie }))
  assert.equal(res.status, 201)
  const data = await res.json()
  assert.deepEqual(data.suppressed, ['email', 'phone'])
  assert.equal(data.lead.website, 'https://hamnen.example')
  const { rows: [row] } = await db.query<{ email: string; phone: string; address: string }>('SELECT email, phone, address FROM lead_contacts WHERE user_id = $1', [await userId(email)])
  assert.deepEqual(row, { email: '', phone: '', address: 'Hamngatan 1' })

  // Andra uppgifter hos samma företag sparas som vanligt
  const other = await (await leads.POST(request('/api/leads', { body: { name: 'Restaurang Hamnen AB', email: 'info@hamnen.example', phone: '031-100 10 01', placeId: 'scb:1001', source: 'scb' }, cookie }))).json()
  assert.equal(other.lead.email, 'info@hamnen.example')
  assert.equal(other.lead.phone, '031-100 10 01')
  assert.equal(other.suppressed, undefined)

  // Spärrlistan kan inte kontrolleras: inget sparas (503)
  delete process.env.ZOLTRA_SUPPRESSION_KEY
  const failed = await leads.POST(request('/api/leads', { body: { name: 'Annat AB', email: 'info@annat.example', placeId: 'scb:1003', source: 'scb' }, cookie }))
  assert.equal(failed.status, 503)
})

test('mejlhistorik och utkorg: spärrad mottagaradress visas inte och sparas inte på nytt', async () => {
  const email = 'sparr-mejlhistorik@example.se'
  const cookie = await createVerifiedUser(authRoute, email)
  const uid = await userId(email)
  await db.query(`INSERT INTO email_generations (user_id, form_data, result) VALUES ($1, $2, $3)`,
    [uid, JSON.stringify({ ...EXAMPLE_DATA, prospectName: 'Restaurang Hamnen AB', prospectEmail: 'anna.svensson@hamnen.example' }), JSON.stringify({ emails: [] })])
  await db.query(`INSERT INTO outbox (user_id, lead_email, lead_name, subject, body) VALUES ($1, 'anna.svensson@hamnen.example', 'Hamnen', 'Ämne', 'Text'), ($1, 'info@hamnen.example', 'Hamnen', 'Ämne', 'Text')`, [uid])
  await suppress('email', 'anna.svensson@hamnen.example')

  const history = await (await load<typeof HistoryRoute>('@/app/api/history/route').GET(request('/api/history', { cookie }))).json()
  assert.equal(history.entries[0].formData.prospectEmail, '')
  assert.equal(history.entries[0].formData.prospectName, 'Restaurang Hamnen AB')
  const outbox = await (await load<typeof OutboxRoute>('@/app/api/outbox/route').GET(request('/api/outbox', { cookie }))).json()
  assert.deepEqual(outbox.entries.map((e: { lead_email: string }) => e.lead_email).sort(), ['', 'info@hamnen.example'])

  // En ny generering till den spärrade adressen sparas utan adressen
  const { saveGeneration } = load<typeof History>('@/lib/history')
  const id = await saveGeneration(uid, { ...EXAMPLE_DATA, prospectEmail: 'ANNA.SVENSSON@hamnen.example' }, { emails: [] } as never)
  const { rows: [saved] } = await db.query<{ form_data: { prospectEmail: string } }>('SELECT form_data FROM email_generations WHERE id = $1', [id])
  assert.equal(saved.form_data.prospectEmail, '')
})

// ─── Sökresultat och gränssnitt ────────────────────────────────────────────

test('sökresultat med kontaktuppgifter (Google-vägen): spärrade döljs, saknad nyckel döljer alla', async () => {
  await suppress('phone', '031-100 10 01')
  const leads = [
    { id: 'g:1', name: 'A', phone: '+46 31 100 10 01', email: 'info@a.example' },
    { id: 'g:2', name: 'B', phone: '031-200 20 02', email: null },
  ]
  const { leads: masked, hidden } = await suppression.maskLeadResults(leads)
  assert.equal(hidden, false)
  assert.deepEqual([masked[0].phone, (masked[0] as { phoneStatus?: string }).phoneStatus, masked[0].email], ['', 'suppressed', 'info@a.example'])
  assert.equal(masked[1].phone, '031-200 20 02')
  delete process.env.ZOLTRA_SUPPRESSION_KEY
  const all = await suppression.maskLeadResults(leads)
  assert.equal(all.hidden, true)
  assert.deepEqual(all.leads.map(l => [l.phone, l.email]), [['', ''], ['', null]])
})

test('gränssnittet: diskret text när en kontaktuppgift är spärrad, värdet visas aldrig', () => {
  const base = { id: 'scb:1', name: 'Restaurang Hamnen AB', address: 'Hamngatan 1', phone: '', website: '', email: null, rating: null, reviewCount: null,
    googleMapsUrl: '', source: 'SCB', sourceId: 'scb', distanceKm: null, isBestMatch: false, matchReason: null, contactStatus: 'loaded' }
  const html = renderToStaticMarkup(createElement(LeadCard, { lead: { ...base, phoneStatus: 'suppressed', emailStatus: 'suppressed' } as never }))
  assert.match(html, /Telefonnumret visas inte efter en invändning/)
  assert.match(html, /E-postadressen visas inte efter en invändning/)
  assert.doesNotMatch(html, /spärrad för marknadsföring/)
  const pipeline = readFileSync(path.join(PROJECT_ROOT, 'components/outreach/PipelineView.tsx'), 'utf8')
  assert.match(pipeline, /suppressed\?\.includes\('email'\)[\s\S]*E-postadressen visas inte efter en invändning/)
  assert.match(pipeline, /suppressed\?\.includes\('phone'\)[\s\S]*Telefonnumret visas inte efter en invändning/)
})

test('ingen publik endpoint för spärrar och inga värden i loggar', () => {
  const routes = readdirSync(path.join(PROJECT_ROOT, 'app/api'), { recursive: true }) as string[]
  // Bara den skyddade administrationsrouten (testad nedan) – ingen annan route för spärrar
  assert.deepEqual(routes.filter(f => /suppress|sparr|spärr/i.test(f) && /route\.ts$/.test(f)).map(f => f.split(path.sep).join('/')), ['admin/suppressions/route.ts'])
  const script = readFileSync(path.join(PROJECT_ROOT, 'tests/suppression.run.ts'), 'utf8')
  assert.match(script, /DEV_URL = 'postgres:\/\/zoltra:zoltra_local@127\.0\.0\.1:54329\/zoltra_dev/)
  assert.ok(!/process\.env\.DATABASE_URL/.test(script), 'skriptet når inte Preview eller Production')
  // Loggrader innehåller aldrig värden, hashar eller nyckeln (strängar räknas inte)
  for (const file of ['lib/leads/suppression.ts', 'lib/maintenance/suppression.ts', 'tests/suppression.run.ts', 'app/api/find-leads/contact/route.ts', 'app/api/admin/suppressions/route.ts']) {
    const lines = readFileSync(path.join(PROJECT_ROOT, file), 'utf8').split('\n').filter(l => /console\.(log|info|warn|error)/.test(l))
    for (const line of lines) {
      const code = line.replace(/'[^']*'|`[^`]*`/g, '')
      assert.ok(!/\b(value|normalized|hash|hashes|suppressionKey|ZOLTRA_SUPPRESSION_KEY|email|phone)\b/.test(code), `${file}: ${line.trim()}`)
    }
  }
})

// ─── Etapp 2: externt ankare (lib/leads/suppressionAnchor.ts) ──────────────

const CHECK: [Suppression.SuppressionKind, string][] = [['email', 'kund@exempel.example']]
const open = () => suppression.loadSuppressions(CHECK)
const closed = () => assert.rejects(open(), suppression.SuppressionUnavailableError)

test('ankare: stämmer det lämnas uppgifter ut; saknat, oläsbart eller ändrat ankare stoppar utlämningen', async () => {
  await suppress('email', 'sparrad@exempel.example')
  assert.equal((await open()).has('email', 'kund@exempel.example'), false)
  assert.equal((await suppression.loadSuppressions([['email', 'sparrad@exempel.example']])).has('email', 'sparrad@exempel.example'), true)

  const text = anchor.text
  const manipulated = JSON.parse(text!)
  manipulated.entries = []
  anchor.text = JSON.stringify(manipulated)
  await closed() // kontrollsumman stämmer inte med ankarets egna poster
  manipulated.digest = 'f'.repeat(64)
  anchor.text = JSON.stringify(manipulated)
  await closed()
  anchor.text = null
  await closed() // ankaret saknas
  const realRead = anchor.read
  anchor.text = text
  anchor.read = async () => { throw new Error('nätverksfel') }
  await closed() // ankaret kan inte läsas
  anchor.read = realRead
  await open()
  // Det simulerade ankaret gäller aldrig på Vercel eller i ett produktionsbygge
  process.env.VERCEL = '1'
  await closed()
  delete process.env.VERCEL
  load<typeof import('@/lib/leads/suppressionAnchor')>('@/lib/leads/suppressionAnchor').setAnchorStoreForTests(null)
  await closed() // inget ankarlager konfigurerat
})

test('ankare: fel nyckel, fel databas eller saknad databasidentitet stoppar utlämningen', async () => {
  process.env.ZOLTRA_SUPPRESSION_KEY = 'en-annan-nyckel-som-ocksa-ar-minst-32-tecken'
  await closed()
  process.env.ZOLTRA_SUPPRESSION_KEY = KEY
  const url = process.env.DATABASE_URL!
  process.env.DATABASE_URL = url.replace('127.0.0.1', 'localhost')
  await closed() // samma databas nås via ett annat namn: räknas som en annan endpoint
  process.env.DATABASE_URL = url
  await db.query(`UPDATE suppression_state SET db_id = '00000000-0000-4000-8000-000000000000'`)
  await closed()
  await db.query('DELETE FROM suppression_state')
  await closed()
  assert.deepEqual((await admin(c => maintenance.verifySuppressions(c))).reasons, ['state_missing'])
  // reconcile återskapar identiteten från ankaret
  const report = await admin(c => maintenance.reconcileSuppressions(c, { execute: true }))
  assert.equal(report.stateCreated, true)
  await open()
  assert.equal(suppression.databaseEndpoint('postgres://u:p@ep-cool-sound-123-pooler.c-2.eu-central-1.aws.neon.tech/neondb'), 'ep-cool-sound-123')
})

test('återställd databas: förlorade spärrar upptäcks, inga uppgifter lämnas ut, reconcile lägger tillbaka dem', async () => {
  await suppress('email', 'sparrad@exempel.example')
  await suppress('phone', '070-174 06 05', 'INV-2026-002')
  await db.query(`DELETE FROM contact_suppressions WHERE kind = 'phone'`) // som en återställning till en tid före spärren
  await closed()
  const verify = await admin(c => maintenance.verifySuppressions(c))
  assert.deepEqual([verify.ok, verify.reasons, verify.missingInDatabase, verify.extraInDatabase], [false, ['digest_mismatch'], 1, 0])
  const dry = await admin(c => maintenance.reconcileSuppressions(c, { execute: false }))
  assert.equal(dry.restored, 1)
  await closed() // torrkörning ändrar inget
  const report = await admin(c => maintenance.reconcileSuppressions(c, { execute: true }))
  assert.deepEqual([report.restored, report.consistent], [1, true])
  assert.equal((await suppression.loadSuppressions([['phone', '+46 70 174 06 05']])).has('phone', '+46 70 174 06 05'), true)
  assert.ok(!/0701740605|sparrad@/.test(JSON.stringify(report) + JSON.stringify(verify)), 'rapporterna visar bara antal')
})

test('ändrat innehåll med samma antal upptäcks; okända rader raderas aldrig automatiskt', async () => {
  await suppress('email', 'sparrad@exempel.example')
  const other = suppression.suppressionHash('email', 'annan@exempel.example')
  await db.query('UPDATE contact_suppressions SET value_hash = $1', [other])
  await closed() // samma antal rader, annat innehåll
  const report = await admin(c => maintenance.reconcileSuppressions(c, { execute: true }))
  assert.deepEqual([report.restored, report.unknownInDatabase, report.consistent], [1, { count: 1, requestRefs: ['INV-2026-001'] }, false])
  assert.equal((await db.query('SELECT 1 FROM contact_suppressions WHERE value_hash = $1', [other])).rows.length, 1, 'den okända raden finns kvar')
  await closed()
  // Efter manuell kontroll mot ärenderegistret tas raden in i ankaret
  assert.equal((await admin(c => maintenance.adoptSuppressions(c, { requestRef: 'INV-2026-001' }))).adopted, 1)
  await open()
})

test('återkallad spärr: tas bort i båda, och återskapas inte av reconcile; kvarvarande rad raderas bara uttryckligen', async () => {
  await suppress('email', 'sparrad@exempel.example')
  const withdraw = (execute: boolean) => admin(c => maintenance.withdrawSuppression(c, { kind: 'email', value: 'Sparrad@exempel.example', requestRef: 'INV-2026-009' }, { execute }))
  assert.equal((await withdraw(false)).removed, true)
  assert.equal((await db.query('SELECT 1 FROM contact_suppressions')).rows.length, 1, 'torrkörning')
  assert.equal((await withdraw(true)).removed, true)
  assert.equal((await suppression.loadSuppressions([['email', 'sparrad@exempel.example']])).has('email', 'sparrad@exempel.example'), false)
  assert.equal(JSON.parse(anchor.text!).entries[0].withdrawn.request_ref, 'INV-2026-009')
  // Databasen återställs till en tid före återkallelsen: raden finns igen
  await db.query(`INSERT INTO contact_suppressions (value_hash, kind, request_ref, verified_by) VALUES ($1, 'email', 'INV-2026-001', 'email_reply')`,
    [suppression.suppressionHash('email', 'sparrad@exempel.example')])
  await closed()
  const kept = await admin(c => maintenance.reconcileSuppressions(c, { execute: true }))
  assert.deepEqual([kept.pendingWithdrawals, kept.withdrawalsApplied, kept.consistent], [1, 0, false])
  assert.equal((await db.query('SELECT 1 FROM contact_suppressions')).rows.length, 1, 'inget raderat utan uttryckligt beslut')
  const applied = await admin(c => maintenance.reconcileSuppressions(c, { execute: true, applyWithdrawals: true }))
  assert.deepEqual([applied.withdrawalsApplied, applied.consistent], [1, true])
  await open()
})

test('samtidiga ändringar: ifMatch stoppar en krock, och ett avbrott efter skrivningen av ankaret stänger utlämningen', async () => {
  // Någon annan ändrar ankaret mellan läsning och skrivning: inget sparas i databasen
  const realWrite = anchor.write
  anchor.write = async function (next, condition) {
    const current = JSON.parse(this.text!)
    this.text = JSON.stringify({ ...current }) + ' '
    return realWrite.call(this, next, condition)
  }
  await assert.rejects(suppress('email', 'sparrad@exempel.example'), /ändrats/)
  assert.equal((await db.query('SELECT 1 FROM contact_suppressions')).rows.length, 0)
  anchor.write = realWrite
  anchor.text = anchor.text!.trim()

  // Ankaret skrivs men transaktionen avbryts före COMMIT: ankaret ligger före databasen → fail closed → reconcile
  anchor.write = async function (next, condition) {
    await realWrite.call(this, next, condition)
    throw new Error('avbrott före COMMIT')
  }
  await assert.rejects(suppress('email', 'sparrad@exempel.example'), /avbrott/)
  anchor.write = realWrite
  assert.equal((await db.query('SELECT 1 FROM contact_suppressions')).rows.length, 0)
  await closed()
  assert.equal((await admin(c => maintenance.reconcileSuppressions(c, { execute: true }))).restored, 1)
  await open()

  // Två administratörer samtidigt: låset gör dem efter varandra, båda spärrarna finns i ankaret
  await Promise.all([suppress('email', 'forsta@exempel.example', 'INV-2026-010'), suppress('email', 'andra@exempel.example', 'INV-2026-011')])
  assert.equal(JSON.parse(anchor.text!).entries.length, 3)
  assert.equal((await admin(c => maintenance.verifySuppressions(c))).ok, true)
})

test('init: skriver aldrig över ett ankare och tar bara in befintliga spärrar efter uttryckligt beslut', async () => {
  await assert.rejects(admin(c => maintenance.initSuppressions(c)), /Ankaret finns redan/)
  await suppress('email', 'sparrad@exempel.example')
  const text = anchor.text
  anchor.text = null // ankaret har försvunnit
  await closed()
  await assert.rejects(admin(c => maintenance.initSuppressions(c, { store: anchor })), /adopt-existing/)
  assert.equal(anchor.text, null)
  const init = await admin(c => maintenance.initSuppressions(c, { store: anchor, adoptExisting: true }))
  assert.equal(init.entries, 1)
  assert.equal(JSON.parse(anchor.text!).dbId, JSON.parse(text!).dbId, 'samma databasidentitet')
  assert.equal((await suppression.loadSuppressions([['email', 'sparrad@exempel.example']])).has('email', 'sparrad@exempel.example'), true)
  // Ändringar kräver att ankaret och databasen stämmer
  await db.query('DELETE FROM contact_suppressions')
  await assert.rejects(suppress('email', 'ny@exempel.example'), /verify och reconcile/)
})

test('Blob-adaptern: på Vercel bara privat Blob via OIDC – ingen fil, inget simulerat ankare, ingen statisk token', async () => {
  const anchors = load<typeof import('@/lib/leads/suppressionAnchor')>('@/lib/leads/suppressionAnchor')
  const saved = { ...process.env }
  try {
    process.env.VERCEL = '1'
    process.env.ZOLTRA_SUPPRESSION_ANCHOR_FILE = '/tmp/finns-inte.json'
    delete process.env.BLOB_STORE_ID
    assert.equal(anchors.anchorStore(), null, 'utan lager: ingen fil som reserv')
    await closed()
    process.env.BLOB_STORE_ID = 'store_test'
    process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_test'
    const store = anchors.anchorStore()!
    assert.notEqual(store, anchor, 'aldrig det simulerade ankaret')
    // En statisk token stoppar anropet innan något skickas (SDK:n skulle annars kunna nå ett annat lager)
    resetFetchCalls()
    await assert.rejects(store.read(), /bara OIDC/)
    await assert.rejects(store.write(JSON.parse(anchor.text!), { create: true }), /bara OIDC/)
    await closed()
    assert.equal(fetchCalls.length, 0, 'inga anrop')
  } finally {
    for (const key of ['VERCEL', 'ZOLTRA_SUPPRESSION_ANCHOR_FILE', 'BLOB_STORE_ID', 'BLOB_READ_WRITE_TOKEN']) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
  const source = readFileSync(path.join(PROJECT_ROOT, 'lib/leads/suppressionAnchor.ts'), 'utf8')
  assert.match(source, /get\(ANCHOR_PATH, \{ access: 'private', useCache: false/)
  assert.match(source, /'create' in condition \? \{ allowOverwrite: false \} : \{ ifMatch: condition\.ifMatch \}/)
  const script = readFileSync(path.join(PROJECT_ROOT, 'tests/suppression.run.ts'), 'utf8')
  assert.match(script, /PREVIEW_IDENTITY = 'neon:noisy-bar-83666831\/br-broad-lake-b9847l48\/neondb'/)
  assert.match(script, /id\.identity === PREVIEW_IDENTITY/)
  assert.match(script, /databaseEndpoint\(url\) === PRODUCTION_ENDPOINT/)
  assert.doesNotMatch(script, /production'/, 'ingen väg till Production')
})

test('byggkontrollen: verify bara i Preview för stripe-preview, alla andra Vercel-byggen spärras', () => {
  // Laddas först här: modulen läser in lib/db, som annars skulle läsas in innan testdatabasen startat
  const { checkMode } = require('./suppression-preview.check') as typeof PreviewCheck
  assert.equal(checkMode({}), 'local')
  assert.equal(checkMode({ VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'stripe-preview' }), 'preview')
  assert.equal(checkMode({ VERCEL: '1', VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'stripe-preview' }), 'block')
  assert.equal(checkMode({ VERCEL: '1', VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' }), 'production', 'Production är aktiverad: verify krävs')
  assert.equal(checkMode({ VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' }), 'block')
  assert.equal(checkMode({ VERCEL: '1', VERCEL_ENV: 'preview' }), 'block')
  assert.deepEqual(JSON.parse(readFileSync(path.join(PROJECT_ROOT, 'lib/launch-gate.json'), 'utf8')), { productionEnabled: true, scbRecheckInProduction: true })
  const config = require(path.join(PROJECT_ROOT, 'next.config.js')) as (phase: string) => unknown
  const saved = { VERCEL: process.env.VERCEL, VERCEL_ENV: process.env.VERCEL_ENV, VERCEL_GIT_COMMIT_REF: process.env.VERCEL_GIT_COMMIT_REF }
  const setEnv = (env: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
  try {
    // Bara Preview av stripe-preview och (med lanseringen aktiverad) Production av main får köra next build på Vercel;
    // byggkontrollen kräver dessutom verify ok
    for (const [env, ref] of [['preview', 'stripe-preview'], ['production', 'main']]) {
      setEnv({ VERCEL: '1', VERCEL_ENV: env, VERCEL_GIT_COMMIT_REF: ref })
      assert.ok(config('phase-production-build'), `${env}/${ref}`)
    }
    for (const [env, ref] of [['production', 'stripe-preview'], ['preview', 'main'], ['development', 'stripe-preview'], ['development', 'main'], [undefined, undefined]]) {
      setEnv({ VERCEL: '1', VERCEL_ENV: env, VERCEL_GIT_COMMIT_REF: ref })
      assert.throws(() => config('phase-production-build'), /spärrat på Vercel/, `${env}/${ref}`)
      assert.ok(config('phase-development-server'))
    }
  } finally {
    setEnv(saved)
  }
  assert.ok(config('phase-production-build'))
})

test('byggkontrollen: bygget tillåts bara när verify gav exakt förväntat i Preview; alla GDPR-fel stoppar', async () => {
  const { buildAllowed, verifyPreview, synchronized } = require('./suppression-preview.check') as typeof PreviewCheck
  // Synkroniserat oavsett antal spärrar; varje avvikelse stoppar
  const report = (active: number, rows = active, extra: Partial<import('@/lib/maintenance/suppression').VerifyReport> = {}) =>
    ({ ok: true, reasons: [] as string[], anchorActive: active, databaseRows: rows, missingInDatabase: 0, extraInDatabase: 0, ...extra })
  for (const n of [0, 1, 3]) assert.equal(synchronized(report(n)), true, `${n} spärrar`)
  for (const r of [
    report(1, 0, { ok: false, reasons: ['digest_mismatch'], missingInDatabase: 1 }),
    report(1, 0, { ok: true, missingInDatabase: 1 }),
    report(3, 4, { ok: true, extraInDatabase: 1 }),
    report(2, 1),
    report(0, 0, { ok: false, reasons: ['anchor_missing'] }),
    report(1, 1, { ok: true, reasons: ['identity_mismatch'] }),
    report(1, 1, { ok: false }),
  ]) assert.equal(synchronized(r), false, JSON.stringify(r))
  assert.equal(buildAllowed('preview', 'expected'), true)
  assert.equal(buildAllowed('production', 'expected'), true, 'bara när checkMode gett production (aktiverad)')
  for (const mode of ['block', 'local'] as const) assert.equal(buildAllowed(mode, 'expected'), false)
  for (const result of ['unexpected', 'init_ok', 'init_unverified', 'init_precondition_failed', 'static_blob_token', 'oidc_token_missing',
    'blob_store_mismatch', 'database_url_missing', 'database_url_invalid', 'production_endpoint', 'key_missing',
    'database_identity_mismatch', 'error:Error', 'error:BlobError', 'error:SuppressionUnavailableError', '']) {
    assert.equal(buildAllowed('preview', result), false, result)
    assert.equal(buildAllowed('production', result), false, result)
  }
  // Kontrollerna före anslutningen ger orsakskoder (påhittade värden, ingen anslutning)
  const base = { VERCEL_OIDC_TOKEN: 'oidc', BLOB_STORE_ID: 'store_AipKWjCJ4Q8vvnX8', DATABASE_URL: 'postgres://u:p@ep-preview-1.x.neon.tech/neondb' }
  assert.equal(await verifyPreview({ ...base, BLOB_READ_WRITE_TOKEN: 'x' }), 'static_blob_token')
  assert.equal(await verifyPreview({ ...base, VERCEL_OIDC_TOKEN: undefined }), 'oidc_token_missing')
  assert.equal(await verifyPreview({ ...base, BLOB_STORE_ID: 'store_other' }), 'blob_store_mismatch')
  assert.equal(await verifyPreview({ ...base, DATABASE_URL: undefined }), 'database_url_missing')
  assert.equal(await verifyPreview({ ...base, DATABASE_URL: 'inte en adress' }), 'database_url_invalid')
  assert.equal(await verifyPreview({ ...base, DATABASE_URL: 'postgres://u:p@ep-proud-feather-b9f7me80-pooler.x.neon.tech/neondb' }), 'production_endpoint')
  const key = process.env.ZOLTRA_SUPPRESSION_KEY
  try {
    delete process.env.ZOLTRA_SUPPRESSION_KEY
    assert.equal(await verifyPreview(base), 'key_missing')
  } finally {
    process.env.ZOLTRA_SUPPRESSION_KEY = key
  }
})

test('byggkontrollen för Production: eget lager och egen nyckel krävs; Preview-lager och Preview-nyckel godtas aldrig', () => {
  const { precheck } = require('./suppression-preview.check') as typeof PreviewCheck
  const { SUPPRESSION_TARGETS } = load<typeof import('@/lib/leads/suppressionTargets')>('@/lib/leads/suppressionTargets')
  const prod = SUPPRESSION_TARGETS.production
  const preview = SUPPRESSION_TARGETS.preview
  const env = { VERCEL_OIDC_TOKEN: 'oidc', BLOB_STORE_ID: 'store_prod', DATABASE_URL: 'postgres://u:p@ep-prod-1.x.neon.tech/neondb' }
  // Som i koden i dag: lager och fingeravtryck fastställda för båda miljöerna
  assert.equal(prod.blobStoreId, 'store_JhdeCRc5kjQiFWBQ')
  assert.notEqual(prod.blobStoreId, preview.blobStoreId)
  assert.equal(preview.keyIdPrefix, 'bb67b7f3')
  assert.equal(prod.keyIdPrefix, 'e2701a9d')
  const live = { ...env, BLOB_STORE_ID: prod.blobStoreId! }
  assert.equal(precheck(live, 'production', 'bb67b7f3'), 'preview_key_in_production')
  assert.equal(precheck(live, 'production', 'aaaaaaaa'), 'key_mismatch', 'bara Production-nyckeln godtas')
  assert.equal(precheck(live, 'production', 'e2701a9d'), null, 'därefter databasidentitet och verify')
  assert.equal(precheck({ ...live, BLOB_STORE_ID: preview.blobStoreId! }, 'production', 'e2701a9d'), 'preview_store_in_production')
  assert.equal(precheck({ ...live, BLOB_STORE_ID: preview.blobStoreId! }, 'preview', 'aaaaaaaa'), 'key_mismatch', 'Preview godtar bara sin egen nyckel')
  const saved = { store: prod.blobStoreId, key: prod.keyIdPrefix, previewKey: preview.keyIdPrefix }
  try {
    prod.blobStoreId = null
    assert.equal(precheck(env, 'production', 'aaaaaaaa'), 'blob_store_unconfigured')
    prod.blobStoreId = 'store_prod'
    assert.equal(precheck({ ...env, BLOB_STORE_ID: preview.blobStoreId! }, 'production', 'aaaaaaaa'), 'preview_store_in_production')
    assert.equal(precheck({ ...env, BLOB_STORE_ID: 'store_annan' }, 'production', 'aaaaaaaa'), 'blob_store_mismatch')
    assert.equal(precheck(env, 'production', ''), 'key_missing')
    preview.keyIdPrefix = null
    assert.equal(precheck(env, 'production', 'aaaaaaaa'), 'preview_key_unpinned')
    preview.keyIdPrefix = 'bbbbbbbb'
    assert.equal(precheck(env, 'production', 'bbbbbbbb'), 'preview_key_in_production')
    prod.keyIdPrefix = null
    assert.equal(precheck(env, 'production', 'aaaaaaaa'), 'key_unpinned')
    prod.keyIdPrefix = 'aaaaaaaa'
    assert.equal(precheck(env, 'production', 'cccccccc'), 'key_mismatch')
    assert.equal(precheck(env, 'production', 'aaaaaaaa'), null)
    // Preview: Production-lagret och Production-endpointen godtas aldrig
    assert.equal(precheck({ ...env, BLOB_STORE_ID: 'store_prod' }, 'preview', 'bbbbbbbb'), 'blob_store_mismatch')
    assert.equal(precheck({ ...env, BLOB_STORE_ID: preview.blobStoreId!, DATABASE_URL: 'postgres://u:p@ep-proud-feather-b9f7me80.x.neon.tech/neondb' }, 'preview', 'bbbbbbbb'), 'production_endpoint')
    assert.equal(precheck({ ...env, BLOB_STORE_ID: preview.blobStoreId! }, 'preview', 'cccccccc'), 'key_mismatch', 'fastställt Preview-fingeravtryck kontrolleras')
  } finally {
    prod.blobStoreId = saved.store
    prod.keyIdPrefix = saved.key
    preview.keyIdPrefix = saved.previewKey
  }
})

test('spärrkontrollen vid körning: bara miljöns egen databas och lager; Production stoppas tills lanseringen aktiveras', () => {
  const { environmentMismatch } = suppression
  const { SUPPRESSION_TARGETS } = load<typeof import('@/lib/leads/suppressionTargets')>('@/lib/leads/suppressionTargets')
  const preview = SUPPRESSION_TARGETS.preview
  const prod = SUPPRESSION_TARGETS.production
  const vercel = (env: Record<string, string>) => ({ VERCEL: '1', ...env })
  assert.equal(environmentMismatch(preview.identity, {}), null, 'lokalt och i tester')
  assert.equal(environmentMismatch(preview.identity, vercel({ VERCEL_ENV: 'preview', BLOB_STORE_ID: preview.blobStoreId! })), null)
  assert.equal(environmentMismatch(prod.identity, vercel({ VERCEL_ENV: 'preview', BLOB_STORE_ID: preview.blobStoreId! })), 'target_identity_mismatch')
  assert.equal(environmentMismatch(preview.identity, vercel({ VERCEL_ENV: 'preview', BLOB_STORE_ID: 'store_annan' })), 'target_store_mismatch')
  assert.equal(environmentMismatch(preview.identity, vercel({ VERCEL_ENV: 'development' })), 'target_unknown')
  // Production (aktiverad): bara Production-databasen och Production-lagret
  assert.equal(environmentMismatch(prod.identity, vercel({ VERCEL_ENV: 'production', BLOB_STORE_ID: prod.blobStoreId! })), null)
  assert.equal(environmentMismatch(prod.identity, vercel({ VERCEL_ENV: 'production', BLOB_STORE_ID: preview.blobStoreId! })), 'target_store_mismatch')
  assert.equal(environmentMismatch(preview.identity, vercel({ VERCEL_ENV: 'production', BLOB_STORE_ID: prod.blobStoreId! })), 'target_identity_mismatch')
})

test('databasidentitet: Neon-projekt, gren och databas från servern; klientstyrda värden godtas aldrig', async () => {
  const row = { db_name: 'neondb', neon_project: 'noisy-bar-83666831', neon_branch: 'br-broad-lake-b9847l48', neon_trusted: 2 }
  const neon = 'neon:noisy-bar-83666831/br-broad-lake-b9847l48/neondb'
  // Ny compute på samma gren (annan endpoint i adressen) ger samma identitet
  assert.deepEqual(suppression.databaseIdentity(row, 'postgres://u:p@ep-a-1-pooler.x.neon.tech/neondb'), { identity: neon })
  assert.deepEqual(suppression.databaseIdentity(row, 'postgres://u:p@ep-b-2.x.neon.tech/neondb'), { identity: neon })
  // Annan gren eller databas ger en annan identitet
  assert.notDeepEqual(suppression.databaseIdentity({ ...row, neon_branch: 'br-other-1' }), { identity: neon })
  assert.notDeepEqual(suppression.databaseIdentity({ ...row, db_name: 'other' }), { identity: neon })
  // Inte serverinställningar (t.ex. satta via options eller SET), eller fel format
  assert.deepEqual(suppression.databaseIdentity({ ...row, neon_trusted: 0 }), { reason: 'identity_untrusted' })
  assert.deepEqual(suppression.databaseIdentity({ ...row, neon_trusted: 1 }), { reason: 'identity_untrusted' })
  assert.deepEqual(suppression.databaseIdentity({ ...row, neon_branch: 'BR/../x' }), { reason: 'identity_invalid' })
  // Utan Neon: lokal identitet, men aldrig på Vercel (fail closed)
  const local = { db_name: 'neondb', neon_project: null, neon_branch: null, neon_trusted: 0 }
  assert.ok('identity' in suppression.databaseIdentity(local, 'postgres://u:p@127.0.0.1:5432/neondb'))
  process.env.VERCEL = '1'
  try {
    assert.deepEqual(suppression.databaseIdentity(local, 'postgres://u:p@127.0.0.1:5432/neondb'), { reason: 'identity_missing' })
  } finally {
    delete process.env.VERCEL
  }

  // Integrerat: en neon.*-inställning som klienten själv satt (SET) godtas inte – verify och init stoppar
  const reasons = await admin(async c => {
    await c.query(`SET neon.project_id = 'noisy-bar-83666831'`)
    await c.query(`SET neon.branch_id = 'br-broad-lake-b9847l48'`)
    try {
      await assert.rejects(maintenance.initSuppressions(c, { adoptExisting: true }), /identity_untrusted|Ankaret finns redan/)
      return (await maintenance.verifySuppressions(c)).reasons
    } finally {
      await c.query('RESET neon.project_id')
      await c.query('RESET neon.branch_id')
    }
  })
  assert.ok(reasons.includes('identity_untrusted'))
})

test('byggkontrollens engångs-init: bara från tomt läge, sedan verify; upprepning och Blob-fel lämnar inget halvt', async () => {
  const { initFromEmpty } = require('./suppression-preview.check') as typeof PreviewCheck
  const { memoryAnchorStore } = load<typeof import('@/lib/leads/suppressionAnchor')>('@/lib/leads/suppressionAnchor')
  const url = process.env.DATABASE_URL
  const states = async () => Number((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM suppression_state')).rows[0].n)
  // Init är avstängd som standard och körs aldrig lokalt
  assert.match(readFileSync(path.join(PROJECT_ROOT, 'tests/suppression-preview.check.ts'), 'utf8'), /^const INIT_ONCE: 'preview' \| 'production' \| null = null$/m)

  // Tomt läge: init och verify lyckas
  await db.query('DELETE FROM suppression_state')
  const store = memoryAnchorStore()
  assert.equal(await admin(c => initFromEmpty(c, store, url)), 'init_ok')
  assert.equal(await states(), 1)
  const created = store.text
  assert.ok(created)
  // Upprepad körning: ankaret finns – inget skrivs om
  assert.equal(await admin(c => initFromEmpty(c, store, url)), 'init_precondition_failed')
  assert.equal(store.text, created)
  assert.equal(await states(), 1)

  // Blob-fel vid skrivning: databasraden rullas tillbaka, inget ankare
  await db.query('DELETE FROM suppression_state')
  const failing = memoryAnchorStore()
  failing.write = async () => { throw new Error('nätverksfel') }
  assert.equal(await admin(c => initFromEmpty(c, failing, url)), 'init_failed:Error')
  assert.equal(await states(), 0)
  assert.equal(failing.text, null)

  // Befintlig identitet utan ankare, eller spärrar i databasen: ingen init (aldrig adopt-existing)
  await db.query(`INSERT INTO suppression_state (db_id) VALUES ('00000000-0000-4000-8000-000000000000')`)
  const fresh = memoryAnchorStore()
  assert.equal(await admin(c => initFromEmpty(c, fresh, url)), 'init_precondition_failed')
  assert.equal(fresh.text, null)
  await db.query('DELETE FROM suppression_state')
  await db.query(`INSERT INTO contact_suppressions (value_hash, kind, request_ref, verified_by) VALUES ('e1:${'a'.repeat(64)}', 'email', 'INV-2026-001', 'email_reply')`)
  assert.equal(await admin(c => initFromEmpty(c, fresh, url)), 'init_precondition_failed')
  assert.equal(fresh.text, null)
  assert.equal(await states(), 0)
})

// ─── Administrationsrouten (app/api/admin/suppressions) ────────────────────

const anchorMod = () => load<typeof import('@/lib/leads/suppressionAnchor')>('@/lib/leads/suppressionAnchor')

test('administrationsrouten: avstängd, ursprung, inloggning, behörighet och lösenord krävs; middleware skyddar /api/admin', async () => {
  const route = load<typeof import('@/app/api/admin/suppressions/route')>('@/app/api/admin/suppressions/route')
  const { middleware, isCrossSiteMutation, config } = load<typeof import('@/middleware')>('@/middleware')
  const PATH = '/api/admin/suppressions'
  const admin = await createVerifiedUser(authRoute, 'admin-sparr@example.se')
  const other = await createVerifiedUser(authRoute, 'kund-sparr@example.se')
  const adminId = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'admin-sparr@example.se'`)).rows[0].id
  const audits = async () => Number((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM suppression_audit')).rows[0].n)
  const body = { action: 'verify', password: 'säkert-lösenord-123' }

  // Middleware omfattar /api/admin och stoppar anrop från andra webbplatser
  assert.ok(new RegExp(`^${config.matcher[0]}$`).test(PATH))
  const foreign = new NextRequest(`${BASE}${PATH}`, { method: 'POST', headers: { origin: 'https://ond.example', 'content-type': 'application/json' } })
  assert.equal(isCrossSiteMutation(foreign), true)
  assert.equal(middleware(foreign).status, 403)

  // Avstängd utan ZOLTRA_SUPPRESSION_ADMIN=1
  assert.equal((await route.POST(request(PATH, { body, cookie: admin }))).status, 404)
  process.env.ZOLTRA_SUPPRESSION_ADMIN = '1'
  process.env.ZOLTRA_ADMIN_USER_IDS = ` ${adminId} , annan-id`
  const external = anchorMod().memoryAuditStore()
  anchorMod().setAuditStoreForTests(external)
  try {
    // Origin krävs och måste vara Zoltras; JSON krävs
    const noOrigin = new NextRequest(`${BASE}${PATH}`, { method: 'POST', headers: { cookie: admin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal((await route.POST(noOrigin)).status, 403)
    const wrongOrigin = new NextRequest(`${BASE}${PATH}`, { method: 'POST', headers: { cookie: admin, origin: 'https://ond.example', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.equal((await route.POST(wrongOrigin)).status, 403)
    const form = new NextRequest(`${BASE}${PATH}`, { method: 'POST', headers: { cookie: admin, origin: BASE, 'content-type': 'text/plain' }, body: JSON.stringify(body) })
    assert.equal((await route.POST(form)).status, 403)
    // Inloggning, behörighet och lösenord
    assert.equal((await route.POST(request(PATH, { body }))).status, 401)
    assert.equal((await route.POST(request(PATH, { body, cookie: other }))).status, 403)
    assert.equal((await route.POST(request(PATH, { body: { ...body, password: 'fel-lösenord' }, cookie: admin }))).status, 403)
    assert.equal(await audits(), 0, 'nekade anrop utför inget och loggas inte som åtgärd')
    // Rätt: verify
    const ok = await route.POST(request(PATH, { body, cookie: admin }))
    assert.equal(ok.status, 200)
    const json = await ok.json() as { result: { ok: boolean }; environment: string }
    assert.deepEqual([json.result.ok, json.environment], [true, 'local'])
    assert.deepEqual((await db.query('SELECT admin_user_id, action, execute, result FROM suppression_audit')).rows,
      [{ admin_user_id: adminId, action: 'verify', execute: false, result: 'ok:dry_run' }])
    assert.equal(external.records.size, 2, 'start- och resultatpost i auditlagret')
    // Utan auditlager utförs inget
    anchorMod().setAuditStoreForTests(null)
    assert.equal((await route.POST(request(PATH, { body, cookie: admin }))).status, 503)
  } finally {
    anchorMod().setAuditStoreForTests(null)
    delete process.env.ZOLTRA_SUPPRESSION_ADMIN
    delete process.env.ZOLTRA_ADMIN_USER_IDS
  }
})

test('övningsspärr (test_drill): bara Preview av stripe-preview, fiktiv adress, reserverad serie; registreras som test', async () => {
  const route = load<typeof import('@/app/api/admin/suppressions/route')>('@/app/api/admin/suppressions/route')
  const PATH = '/api/admin/suppressions'
  const drillAdmin = await createVerifiedUser(authRoute, 'admin3-sparr@example.se')
  const adminId = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'admin3-sparr@example.se'`)).rows[0].id
  const REF = 'INV-2026-900001'
  const drill = { action: 'add', requestRef: REF, kind: 'email', value: 'test@exempel.example', verifiedBy: 'test_drill' }
  const call = async (body: Record<string, unknown>, env: Record<string, string> = {}) => {
    Object.assign(process.env, env)
    try {
      const res = await route.POST(request(PATH, { body: { password: 'säkert-lösenord-123', ...body }, cookie: drillAdmin }))
      return { status: res.status, json: await res.json() as Record<string, unknown> }
    } finally {
      for (const k of Object.keys(env)) delete process.env[k]
    }
  }
  const preview = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'stripe-preview' }
  const audits = async () => (await db.query<{ test_drill: boolean; execute: boolean; result: string }>(
    'SELECT test_drill, execute, result FROM suppression_audit WHERE admin_user_id = $1 ORDER BY id', [adminId])).rows
  const drillRows = async () => Number((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM contact_suppressions WHERE verified_by = 'test_drill'`)).rows[0].n)
  process.env.ZOLTRA_SUPPRESSION_ADMIN = '1'
  process.env.ZOLTRA_ADMIN_USER_IDS = adminId
  const external = anchorMod().memoryAuditStore()
  anchorMod().setAuditStoreForTests(external)
  try {
    // Förbjudet: fel miljö (lokalt/Development, Production, annan gren) – även som torrkörning
    for (const env of [{} as Record<string, string>, { VERCEL_ENV: 'development', VERCEL_GIT_COMMIT_REF: 'stripe-preview' },
      { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'stripe-preview' }, { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' },
      { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' }]) {
      const r = await call(drill, env)
      assert.equal(r.status, 400, JSON.stringify(env))
      assert.match(String(r.json.error), /bara i Preview av stripe-preview/)
    }
    // Förbjudet i Preview: annan domän, underdomän, telefon, fel serie
    for (const body of [{ ...drill, value: 'test@exempel.se' }, { ...drill, value: 'test@sub.exempel.example' },
      { ...drill, value: 'test@exempel.example.se' }, { ...drill, kind: 'phone', value: '070-123 45 67' },
      { ...drill, requestRef: 'INV-2026-010' }, { ...drill, requestRef: 'INV-2026-90001' }, { ...drill, requestRef: 'INV-2026-800001' }]) {
      assert.equal((await call(body, preview)).status, 400, JSON.stringify(body))
    }
    // Den reserverade serien får aldrig användas för en verklig verifiering
    for (const env of [{} as Record<string, string>, preview]) {
      const r = await call({ ...drill, verifiedBy: 'email_reply' }, env)
      assert.equal(r.status, 400)
      assert.match(String(r.json.error), /reserverad för övningsspärrar/)
    }
    assert.deepEqual(await audits(), [], 'nekade anrop loggas inte och utför inget')
    assert.equal(await drillRows(), 0)
    // Även direkt i underhållskoden och i databasen
    await assert.rejects(admin(c => maintenance.addSuppression(c, { kind: 'email', value: 'test@exempel.example', requestRef: REF, verifiedBy: 'test_drill' }, { execute: true })), /bara i Preview/)
    await assert.rejects(db.query(`INSERT INTO contact_suppressions (value_hash, kind, request_ref, verified_by) VALUES ('e1:${'0'.repeat(64)}', 'email', 'INV-2026-010', 'test_drill')`))
    await assert.rejects(db.query(`INSERT INTO contact_suppressions (value_hash, kind, request_ref, verified_by) VALUES ('e1:${'0'.repeat(64)}', 'email', 'INV-2026-010', 'okänd')`))

    // Tillåtet i Preview av stripe-preview: torrkörning och sedan spärr, uttryckligen som test
    const dry = await call(drill, preview)
    assert.deepEqual([dry.status, dry.json.testDrill, dry.json.execute], [200, true, false])
    assert.equal(await drillRows(), 0)
    const added = await call({ ...drill, execute: true }, preview)
    assert.deepEqual([added.status, added.json.testDrill], [200, true])
    assert.deepEqual((await db.query(`SELECT request_ref, verified_by FROM contact_suppressions WHERE verified_by = 'test_drill'`)).rows,
      [{ request_ref: REF, verified_by: 'test_drill' }])
    assert.deepEqual(await audits(), [{ test_drill: true, execute: false, result: 'ok:dry_run' }, { test_drill: true, execute: true, result: 'ok' }])
    const records = Array.from(external.records.values()).map(r => JSON.parse(String(r)) as { testDrill: boolean })
    assert.ok(records.length === 4 && records.every(r => r.testDrill === true), 'Blob-auditposterna markerade som test')
    // Verifieringen godtar övningsspärren och ankaret stämmer
    assert.equal(((await call({ action: 'verify' }, preview)).json.result as { ok: boolean }).ok, true)
    // Städning: återkallas med bekräftelse (vanlig withdraw)
    const withdrawn = await call({ action: 'withdraw', requestRef: REF, kind: 'email', value: drill.value, execute: true, confirm: `withdraw:${REF}` })
    assert.equal(withdrawn.status, 200)
    assert.equal(await drillRows(), 0)
    assert.equal((await db.query('SELECT test_drill FROM suppression_audit WHERE admin_user_id = $1 AND action = $2', [adminId, 'withdraw'])).rows[0].test_drill, false)
  } finally {
    anchorMod().setAuditStoreForTests(null)
    delete process.env.ZOLTRA_SUPPRESSION_ADMIN
    delete process.env.ZOLTRA_ADMIN_USER_IDS
  }
})

test('administrationsrouten: add och withdraw med ärendereferens och bekräftelse, auditlogg, fail closed och inga värden ut', async () => {
  const route = load<typeof import('@/app/api/admin/suppressions/route')>('@/app/api/admin/suppressions/route')
  const PATH = '/api/admin/suppressions'
  const admin = await createVerifiedUser(authRoute, 'admin2-sparr@example.se')
  const adminId = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'admin2-sparr@example.se'`)).rows[0].id
  const password = 'säkert-lösenord-123'
  const VALUE = 'sparrad-admin@exempel.example'
  const HASH = suppression.suppressionHash('email', VALUE)!
  const call = async (body: Record<string, unknown>) => {
    const res = await route.POST(request(PATH, { body: { password, ...body }, cookie: admin }))
    return { status: res.status, text: await res.text() }
  }
  const rows = async () => Number((await db.query<{ n: number }>('SELECT count(*)::int AS n FROM contact_suppressions')).rows[0].n)
  const logged: string[] = []
  const { log, error } = console
  console.log = (...a: unknown[]) => { logged.push(a.join(' ')) }
  console.error = (...a: unknown[]) => { logged.push(a.join(' ')) }
  process.env.ZOLTRA_SUPPRESSION_ADMIN = '1'
  process.env.ZOLTRA_ADMIN_USER_IDS = adminId
  const external = anchorMod().memoryAuditStore()
  anchorMod().setAuditStoreForTests(external)
  const responses: string[] = []
  try {
    // Externa auditloggen kan inte skrivas (t.ex. Blob/OIDC nekad): inget utförs, ingen databasrad
    const realAppend = external.append
    external.append = async () => { throw new Error('Blob nekade') }
    const blocked = await call({ action: 'add', requestRef: 'INV-2026-010', kind: 'email', value: VALUE, verifiedBy: 'email_reply', execute: true })
    external.append = realAppend
    assert.equal(blocked.status, 503)
    assert.equal(await rows(), 0)
    assert.equal((await db.query('SELECT 1 FROM suppression_audit WHERE admin_user_id = $1', [adminId])).rows.length, 0)
    // Append-only: ett befintligt namn skrivs aldrig över
    await external.append('dubblett.json', { a: 1 })
    await assert.rejects(external.append('dubblett.json', { a: 2 }), anchorMod().AnchorConflictError)
    external.records.delete('dubblett.json')

    // Validering: ärendereferens, typ, värde och verifieringssätt
    assert.equal((await call({ action: 'add', kind: 'email', value: VALUE, verifiedBy: 'email_reply' })).status, 400)
    assert.equal((await call({ action: 'add', requestRef: 'INV-2026-010', kind: 'fax', value: VALUE, verifiedBy: 'email_reply' })).status, 400)
    assert.equal((await call({ action: 'add', requestRef: 'INV-2026-010', kind: 'email', value: 'inte en adress', verifiedBy: 'email_reply' })).status, 400)
    assert.equal((await call({ action: 'add', requestRef: 'INV-2026-010', kind: 'email', value: VALUE, verifiedBy: 'gissning' })).status, 400)
    assert.equal((await call({ action: 'drop' })).status, 400)

    // Torrkörning ändrar inget
    const dry = await call({ action: 'add', requestRef: 'INV-2026-010', kind: 'email', value: VALUE, verifiedBy: 'email_reply' })
    responses.push(dry.text)
    assert.equal(dry.status, 200)
    assert.equal(await rows(), 0)

    // Blob-fel vid skrivning: 503, inget i databasen, ankaret oförändrat, auditloggen visar felet
    const before = anchor.text
    const realWrite = anchor.write
    anchor.write = async () => { throw new Error('OIDC/Blob nekade') }
    const failed = await call({ action: 'add', requestRef: 'INV-2026-010', kind: 'email', value: VALUE, verifiedBy: 'email_reply', execute: true })
    anchor.write = realWrite
    responses.push(failed.text)
    assert.equal(failed.status, 503)
    assert.deepEqual([await rows(), anchor.text], [0, before])
    // Oläsbart ankare (t.ex. OIDC nekad vid läsning): 503 och inget ändras
    const realRead = anchor.read
    anchor.read = async () => { throw new Error('OIDC nekad') }
    assert.equal((await call({ action: 'add', requestRef: 'INV-2026-010', kind: 'email', value: VALUE, verifiedBy: 'email_reply', execute: true })).status, 503)
    anchor.read = realRead
    assert.equal(await rows(), 0)

    // Auditloggen kan inte skrivas: inget utförs
    await db.query('ALTER TABLE suppression_audit RENAME TO suppression_audit_x')
    const noAudit = await call({ action: 'add', requestRef: 'INV-2026-010', kind: 'email', value: VALUE, verifiedBy: 'email_reply', execute: true })
    await db.query('ALTER TABLE suppression_audit_x RENAME TO suppression_audit')
    assert.deepEqual([noAudit.status, await rows()], [503, 0])

    // Spärren registreras
    const added = await call({ action: 'add', requestRef: 'INV-2026-010', kind: 'email', value: VALUE, verifiedBy: 'email_reply', execute: true })
    responses.push(added.text)
    assert.equal(added.status, 200)
    assert.equal((await suppression.loadSuppressions([['email', VALUE]])).has('email', VALUE), true)

    // Återkallelse och reconcile --execute kräver bekräftelse med åtgärd och ärendereferens
    assert.equal((await call({ action: 'withdraw', requestRef: 'INV-2026-011', kind: 'email', value: VALUE, execute: true })).status, 400)
    assert.equal((await call({ action: 'withdraw', requestRef: 'INV-2026-011', kind: 'email', value: VALUE, execute: true, confirm: 'withdraw:INV-2026-999' })).status, 400)
    assert.equal(await rows(), 1)
    assert.equal((await call({ action: 'reconcile', execute: true })).status, 400)
    assert.equal((await call({ action: 'reconcile', requestRef: 'INV-2026-012', execute: true })).status, 400)
    assert.equal((await call({ action: 'reconcile', applyWithdrawals: true })).status, 400)
    const reconcile = await call({ action: 'reconcile' })
    responses.push(reconcile.text)
    assert.equal(reconcile.status, 200)
    const withdrawn = await call({ action: 'withdraw', requestRef: 'INV-2026-011', kind: 'email', value: VALUE, execute: true, confirm: 'withdraw:INV-2026-011' })
    responses.push(withdrawn.text)
    assert.equal(withdrawn.status, 200)
    assert.equal(await rows(), 0)

    // Auditloggen: administratör, åtgärd, ärendereferens, tidpunkt och resultat – inga värden
    const audit = (await db.query<{ action: string; execute: boolean; request_ref: string | null; result: string; admin_user_id: string }>(
      'SELECT admin_user_id, action, execute, request_ref, result FROM suppression_audit WHERE admin_user_id = $1 ORDER BY id', [adminId])).rows
    assert.ok(audit.every(a => !/@|e1:/.test(JSON.stringify(a))))
    assert.deepEqual(audit.map(a => `${a.action}:${a.execute}:${a.request_ref}:${a.result}`), [
      'add:false:INV-2026-010:ok:dry_run',
      'add:true:INV-2026-010:error:Error',
      'add:true:INV-2026-010:error:Error',
      'add:true:INV-2026-010:ok',
      'reconcile:false:null:ok:dry_run',
      'withdraw:true:INV-2026-011:ok',
    ])

    // Simulerad återställning av databasen: auditraderna försvinner, men historiken finns kvar i auditlagret
    await db.query('DELETE FROM suppression_audit')
    const kept = Array.from(external.records.values()).map(r => JSON.parse(r) as { auditId: string; phase: string; adminUserId: string; action: string; requestRef: string | null; result?: string; at: string })
    const results = kept.filter(r => r.phase === 'result')
    assert.deepEqual(results.map(r => `${r.action}:${r.requestRef}:${r.result}`), [
      'add:INV-2026-010:ok:dry_run',
      'add:INV-2026-010:error:Error',
      'add:INV-2026-010:error:Error',
      'add:INV-2026-010:aborted:audit_db',
      'add:INV-2026-010:ok',
      'reconcile:null:ok:dry_run',
      'withdraw:INV-2026-011:ok',
    ])
    assert.ok(kept.every(r => r.adminUserId === adminId && r.at), 'administratör och tidpunkt i varje post')
    // Upprepade anrop: varje åtgärd har ett eget id och egna objekt (start + resultat)
    assert.equal(new Set(kept.map(r => r.auditId)).size, 7)
    assert.equal(external.records.size, 14)
    responses.push(Array.from(external.records.keys()).join('\n'), Array.from(external.records.values()).join('\n'))
  } finally {
    anchorMod().setAuditStoreForTests(null)
    console.log = log
    console.error = error
    delete process.env.ZOLTRA_SUPPRESSION_ADMIN
    delete process.env.ZOLTRA_ADMIN_USER_IDS
  }
  // Inga kontaktuppgifter, hashar eller nyckeln i svar eller loggar
  const out = responses.join('\n') + logged.join('\n')
  assert.ok(!out.includes(VALUE) && !out.includes(HASH) && !out.includes(HASH.slice(3)) && !out.includes(KEY), 'inga värden ut')
})
