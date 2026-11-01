import { fetchCalls, resetFetchCalls } from './setup'
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import type * as RateLimit from '@/lib/rateLimit'
import type * as CostCaps from '@/lib/costCaps'
import type * as Orphans from '@/lib/maintenance/orphans'
import type * as Db from '@/lib/db'
import { isCrossSiteMutation } from '@/middleware'
import { NextRequest } from 'next/server'
import { BASE, request, startTestDatabase, load, createVerifiedUser, type TestDb } from './helpers'
import type * as FindLeadsRoute from '@/app/api/find-leads/route'
import type * as GenerateEmailRoute from '@/app/api/generate-email/route'
import type * as GmailStartRoute from '@/app/api/auth/gmail/route'
import type * as GmailCallbackRoute from '@/app/api/auth/gmail/callback/route'
import type * as OutlookCallbackRoute from '@/app/api/auth/outlook/callback/route'
import type * as OutlookStartRoute from '@/app/api/auth/outlook/route'
import type * as SendRoute from '@/app/api/send/route'
import type * as FollowupsRoute from '@/app/api/cron/followups/route'
import type * as ReplyCheckRoute from '@/app/api/cron/reply-check/route'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'

let findLeads: typeof FindLeadsRoute.POST
let generateEmail: typeof GenerateEmailRoute.POST
let gmailStart: typeof GmailStartRoute.GET
let gmailCallback: typeof GmailCallbackRoute.GET
let outlookCallback: typeof OutlookCallbackRoute.GET
let db: TestDb
let stopDb: () => Promise<void>
let session: string

before(async () => {
  process.env.GOOGLE_PLACES_API_KEY = 'test-places-key'
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  findLeads = load<typeof FindLeadsRoute>('@/app/api/find-leads/route').POST
  generateEmail = load<typeof GenerateEmailRoute>('@/app/api/generate-email/route').POST
  gmailStart = load<typeof GmailStartRoute>('@/app/api/auth/gmail/route').GET
  gmailCallback = load<typeof GmailCallbackRoute>('@/app/api/auth/gmail/callback/route').GET
  outlookCallback = load<typeof OutlookCallbackRoute>('@/app/api/auth/outlook/callback/route').GET
  session = await createVerifiedUser(load<typeof AuthRoute>('@/app/api/auth/[...all]/route'), 'sakerhet@example.se')
})
after(() => stopDb())
beforeEach(() => resetFetchCalls())

// En förfalskad kvotcookie som påstår Pro Max, extra kvot och noll förbrukning
const FORGED_QUOTA = `zoltra_quota=${encodeURIComponent(JSON.stringify({
  planId: 'pro_max', leadsUsed: -100, mailUsed: 0, extraLeadsQuota: 9999, extraMailQuota: 9999,
}))}`

const VALID_EMAIL_BODY = {
  companyName: 'Testbolaget AB', companyDescription: 'Vi städar kontor', productService: 'Kontorsstädning',
  targetAudience: 'Kontor', prospectName: 'Kund AB', prospectIndustry: 'Kontor',
  tone: 'Professionell', length: 'Kort', language: 'Svenska', cta: 'Boka möte',
}

async function setUsage(column: 'leads_used' | 'credits_used', value: number) {
  await db.query(
    `INSERT INTO usage_counters (user_id, period_start, ${column})
     SELECT id, to_timestamp(0), $1 FROM users WHERE email = 'sakerhet@example.se'
     ON CONFLICT (user_id, period_start) DO UPDATE SET ${column} = $1`,
    [value]
  )
}

// ─── B1: plan/kvot går inte att manipulera via cookien ─────────────────────

test('B1: kvotcookien ignoreras – förbrukningen i databasen avgör (leads)', async () => {
  await setUsage('leads_used', 2)
  const res = await findLeads(request('/api/find-leads', {
    body: { leadIndustry: 'bygg', searchCity: 'Göteborg' }, cookie: `${session}; ${FORGED_QUOTA}`,
  }))
  assert.equal(res.status, 402)
  assert.match((await res.json()).error, /alla 2 leadsökningar som ingår i Free/)
  assert.equal(fetchCalls.length, 0)
})

// ─── B2: inga obegränsade AI-anrop ─────────────────────────────────────────

test('B2: förfalskad Pro Max-cookie ger inga extra AI-genereringar', async () => {
  await setUsage('credits_used', 30)
  const res = await generateEmail(request('/api/generate-email', { body: VALID_EMAIL_BODY, cookie: `${session}; ${FORGED_QUOTA}` }))
  assert.equal(res.status, 402)
  assert.equal(fetchCalls.length, 0)
})

// ─── B14: rate limiting (kontrolleras före inloggning och kvot) ────────────

test('B14: find-leads ger 429 efter 10 anrop från samma IP, andra IP påverkas inte', async () => {
  for (let i = 0; i < 10; i++) {
    const res = await findLeads(request('/api/find-leads', { body: {}, ip: '10.14.0.1' }))
    assert.equal(res.status, 401, `anrop ${i + 1} ska nå inloggningskontrollen`)
  }
  const blocked = await findLeads(request('/api/find-leads', { body: {}, ip: '10.14.0.1' }))
  assert.equal(blocked.status, 429)
  assert.ok(Number(blocked.headers.get('retry-after')) > 0)
  const body = await blocked.json()
  assert.match(body.error, /För många förfrågningar/)
  assert.deepEqual(body.leads, [])

  const other = await findLeads(request('/api/find-leads', { body: {}, ip: '10.14.0.2' }))
  assert.equal(other.status, 401)
  assert.equal(fetchCalls.length, 0)
})

test('B14: generate-email ger 429 efter 20 anrop från samma IP', async () => {
  for (let i = 0; i < 20; i++) {
    const res = await generateEmail(request('/api/generate-email', { body: {}, ip: '10.14.1.1' }))
    assert.equal(res.status, 401)
  }
  const blocked = await generateEmail(request('/api/generate-email', { body: {}, ip: '10.14.1.1' }))
  assert.equal(blocked.status, 429)
  assert.equal(fetchCalls.length, 0)
})

test('B14: spärren ligger i databasen (delas mellan serverinstanser) och fönstret återställs', async () => {
  const { rateLimit } = load<typeof RateLimit>('@/lib/rateLimit')
  assert.equal((await rateLimit(['test:fönster'], 2, 60_000)).ok, true)
  assert.equal((await rateLimit(['test:fönster'], 2, 60_000)).ok, true)
  const blocked = await rateLimit(['test:fönster'], 2, 60_000)
  assert.equal(blocked.ok, false)
  assert.ok(blocked.retryAfterSec > 0 && blocked.retryAfterSec <= 60)
  const { rows } = await db.query<{ count: number }>(`SELECT count FROM api_rate_limits WHERE key = 'test:fönster'`)
  assert.equal(rows[0].count, 3)

  await db.query(`UPDATE api_rate_limits SET window_start = NOW() - INTERVAL '2 minutes' WHERE key = 'test:fönster'`)
  assert.equal((await rateLimit(['test:fönster'], 2, 60_000)).ok, true)
})

test('B14: samtidiga anrop räknas korrekt (atomär räkning)', async () => {
  const { rateLimit } = load<typeof RateLimit>('@/lib/rateLimit')
  const results = await Promise.all(Array.from({ length: 12 }, () => rateLimit(['test:samtidigt'], 5, 60_000)))
  assert.equal(results.filter(r => r.ok).length, 5)
})

test('B14: gamla rader i säkerhetstabellerna rensas', async () => {
  const { pruneSecurityTables } = load<typeof RateLimit>('@/lib/rateLimit')
  await db.query(`INSERT INTO api_rate_limits (key, window_start, count) VALUES ('test:gammal', NOW() - INTERVAL '2 days', 1)`)
  await db.query(`INSERT INTO inflight_requests (key, expires_at) VALUES ('test:utgånget', NOW() - INTERVAL '1 minute')`)
  await db.query(`INSERT INTO rate_limits (id, key, count, "lastRequest") VALUES
    ('gammal', 'test:ba-gammal', 1, (EXTRACT(EPOCH FROM NOW() - INTERVAL '2 days') * 1000)::bigint),
    ('aktuell', 'test:ba-aktuell', 1, (EXTRACT(EPOCH FROM NOW()) * 1000)::bigint)`)
  await pruneSecurityTables()
  const { rows: ba } = await db.query<{ key: string }>(`SELECT key FROM rate_limits WHERE key LIKE 'test:ba-%'`)
  assert.deepEqual(ba.map(r => r.key), ['test:ba-aktuell'])
  const { rows } = await db.query<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM api_rate_limits WHERE key = 'test:gammal') + (SELECT COUNT(*) FROM inflight_requests WHERE key = 'test:utgånget') AS n`
  )
  assert.equal(Number(rows[0].n), 0)
})

// ─── Parallella anrop: högst ett pågående per användare ────────────────────

async function userId(): Promise<string> {
  return (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'sakerhet@example.se'`)).rows[0].id
}

test('Lås: endast ett av flera samtidiga anrop får låset', async () => {
  const { acquireInflight, releaseInflight } = load<typeof CostCaps>('@/lib/costCaps')
  const results = await Promise.all(Array.from({ length: 8 }, () => acquireInflight('test:lås', 60)))
  assert.equal(results.filter(Boolean).length, 1)
  await releaseInflight('test:lås')
  assert.equal(await acquireInflight('test:lås', 60), true)
  await releaseInflight('test:lås')
})

test('Lås: pågående leadsökning ger 409 utan externa anrop eller kreditavdrag', async () => {
  const id = await userId()
  await db.query(`INSERT INTO inflight_requests (key, expires_at) VALUES ($1, NOW() + INTERVAL '1 minute')`, [`find-leads:${id}`])
  const before = await db.query(`SELECT COALESCE(SUM(credits_used), 0)::int AS c FROM usage_counters WHERE user_id = $1`, [id])
  const res = await findLeads(request('/api/find-leads', { body: { leadIndustry: 'bygg', searchCity: 'Göteborg' }, cookie: session }))
  assert.equal(res.status, 409)
  assert.match((await res.json()).error, /pågår fortfarande/)
  assert.equal(fetchCalls.length, 0)
  const after = await db.query(`SELECT COALESCE(SUM(credits_used), 0)::int AS c FROM usage_counters WHERE user_id = $1`, [id])
  assert.deepEqual(after.rows, before.rows)
  // Låset från ett annat anrop släpps inte av det nekade anropet
  assert.equal((await db.query(`SELECT 1 FROM inflight_requests WHERE key = $1`, [`find-leads:${id}`])).rows.length, 1)
})

test('Lås: utgånget lås (t.ex. efter krasch) tas över och släpps efter anropet', async () => {
  const id = await userId()
  await db.query(`UPDATE inflight_requests SET expires_at = NOW() - INTERVAL '1 second' WHERE key = $1`, [`find-leads:${id}`])
  const res = await findLeads(request('/api/find-leads', { body: { leadIndustry: 'bygg', searchCity: 'Göteborg' }, cookie: session }))
  assert.notEqual(res.status, 409)
  assert.equal((await db.query(`SELECT 1 FROM inflight_requests WHERE key = $1`, [`find-leads:${id}`])).rows.length, 0)
})

test('Lås: pågående generering ger 409', async () => {
  const id = await userId()
  await db.query(`INSERT INTO inflight_requests (key, expires_at) VALUES ($1, NOW() + INTERVAL '1 minute')`, [`generate-email:${id}`])
  const res = await generateEmail(request('/api/generate-email', { body: VALID_EMAIL_BODY, cookie: session }))
  assert.equal(res.status, 409)
  assert.equal(fetchCalls.length, 0)
  await db.query(`DELETE FROM inflight_requests WHERE key = $1`, [`generate-email:${id}`])
})

// ─── Kostnadstak per dag ───────────────────────────────────────────────────

test('Kostnadstak: samtidiga reservationer överskrider aldrig taket', async () => {
  const { reserveDailyCaps } = load<typeof CostCaps>('@/lib/costCaps')
  const entry = { key: 'test:tak', units: 1, cap: 5, scope: 'global' as const }
  const results = await Promise.all(Array.from({ length: 15 }, () => reserveDailyCaps([entry])))
  assert.equal(results.filter(r => r === null).length, 5)
})

test('Kostnadstak: allt eller inget – en post som inte ryms reserverar inga andra', async () => {
  const { reserveDailyCaps } = load<typeof CostCaps>('@/lib/costCaps')
  const exceeded = await reserveDailyCaps([
    { key: 'test:del-a', units: 1, cap: 10, scope: 'user' },
    { key: 'test:del-b', units: 3, cap: 2, scope: 'global' },
  ])
  assert.equal(exceeded?.key, 'test:del-b')
  assert.equal((await db.query(`SELECT 1 FROM daily_caps WHERE key = 'test:del-a'`)).rows.length, 0)
})

test('Kostnadstak: globalt tak för AI ger 503 före kreditavdrag och externa anrop', async () => {
  await db.query(`INSERT INTO daily_caps (day, key, units) VALUES ((NOW() AT TIME ZONE 'Europe/Stockholm')::date, 'global:ai', 1000000)
                  ON CONFLICT (day, key) DO UPDATE SET units = 1000000`)
  try {
    const res = await generateEmail(request('/api/generate-email', { body: VALID_EMAIL_BODY, cookie: session }))
    assert.equal(res.status, 503)
    assert.match((await res.json()).error, /Zoltra har nått dagens gräns/)
    const lead = await findLeads(request('/api/find-leads', { body: { leadIndustry: 'bygg', searchCity: 'Göteborg' }, cookie: session }))
    assert.ok([402, 503].includes(lead.status))
    assert.equal(fetchCalls.length, 0)
  } finally {
    await db.query(`DELETE FROM daily_caps WHERE key = 'global:ai'`)
  }
})

test('Kostnadstak: användarens dagstak för AI ger 429', async () => {
  const id = await userId()
  await db.query(`INSERT INTO daily_caps (day, key, units) VALUES ((NOW() AT TIME ZONE 'Europe/Stockholm')::date, $1, 200)
                  ON CONFLICT (day, key) DO UPDATE SET units = 200`, [`user:${id}:ai`])
  const res = await generateEmail(request('/api/generate-email', { body: VALID_EMAIL_BODY, cookie: session }))
  assert.equal(res.status, 429)
  assert.match((await res.json()).error, /Du har nått dagens gräns för mejlförslag/)
  assert.equal(fetchCalls.length, 0)
})

// ─── Gmail/Outlook är avstängt ─────────────────────────────────────────────

test('Mejlintegrationer: alla rutter ger 404 utan externa anrop och befintliga kopplingar lämnas orörda', async () => {
  const id = await userId()
  await db.query(
    `INSERT INTO connected_accounts (user_id, provider, email, access_token, refresh_token, expires_at)
     VALUES ($1, 'gmail', 'sakerhet@gmail.example', 'gammal-token', 'gammal-refresh', NOW() - INTERVAL '1 hour')`, [id]
  )
  const routes: Array<() => Promise<Response>> = [
    () => gmailStart(request('/api/auth/gmail', { cookie: session })),
    () => gmailCallback(request('/api/auth/gmail/callback?code=kod&state=s1', { cookie: `${session}; zoltra_oauth_state_gmail=s1` })),
    () => load<typeof OutlookStartRoute>('@/app/api/auth/outlook/route').GET(request('/api/auth/outlook', { cookie: session })),
    () => outlookCallback(request('/api/auth/outlook/callback?code=kod&state=s1', { cookie: `${session}; zoltra_oauth_state_outlook=s1` })),
    () => load<typeof SendRoute>('@/app/api/send/route').POST(request('/api/send', { body: { to: 'kund@example.se', subject: 'Hej', body: 'Text' }, cookie: session })),
    () => load<typeof FollowupsRoute>('@/app/api/cron/followups/route').GET(request('/api/cron/followups')),
    () => load<typeof ReplyCheckRoute>('@/app/api/cron/reply-check/route').GET(request('/api/cron/reply-check')),
  ]
  for (const call of routes) {
    const res = await call()
    assert.equal(res.status, 404)
    assert.equal(res.headers.get('location'), null)
  }
  assert.equal(fetchCalls.length, 0)
  const { rows } = await db.query<{ access_token: string }>('SELECT access_token FROM connected_accounts WHERE user_id = $1', [id])
  assert.equal(rows[0].access_token, 'gammal-token')
})

// ─── Ursprungskontroll (CSRF) för egna API-rutter ──────────────────────────

function apiRequest(method: string, headers: Record<string, string>) {
  return new NextRequest(`${BASE}/api/leads`, { method, headers: { host: new URL(BASE).host, ...headers } })
}

test('CSRF: ändrande anrop från annan webbplats avvisas, egna och icke-webbläsare tillåts', () => {
  assert.equal(isCrossSiteMutation(apiRequest('POST', { origin: 'https://angripare.example' })), true)
  assert.equal(isCrossSiteMutation(apiRequest('DELETE', { 'sec-fetch-site': 'cross-site' })), true)
  assert.equal(isCrossSiteMutation(apiRequest('POST', { origin: 'null' })), true)
  assert.equal(isCrossSiteMutation(apiRequest('POST', { origin: BASE, 'sec-fetch-site': 'same-origin' })), false)
  assert.equal(isCrossSiteMutation(apiRequest('POST', {})), false)
  assert.equal(isCrossSiteMutation(apiRequest('GET', { origin: 'https://angripare.example' })), false)
})

// ─── Städning av äldre anonyma rader ───────────────────────────────────────

test('Städning: torrkörning räknar, radering tar bara rader utan konto och validerar nycklarna', async () => {
  const { countOrphans, deleteOrphans } = load<typeof Orphans>('@/lib/maintenance/orphans')
  const id = await userId()
  await db.query(`INSERT INTO lead_contacts (user_id, name, email) VALUES ($1, 'Riktig kund', 'riktig@example.se')`, [id])
  await db.exec(`ALTER TABLE lead_contacts DISABLE TRIGGER ALL;
    INSERT INTO lead_contacts (user_id, name, email) VALUES ('anonym-gammal-session', 'Gammal', 'gammal@example.se');
    ALTER TABLE lead_contacts ENABLE TRIGGER ALL;`)

  const client = await load<typeof Db>('@/lib/db').pool!.connect()
  try {
    const counts = await countOrphans(client)
    assert.equal(counts.lead_contacts, 1)
    assert.equal((await db.query(`SELECT 1 FROM lead_contacts WHERE user_id = 'anonym-gammal-session'`)).rows.length, 1)

    const deleted = await deleteOrphans(client)
    assert.equal(deleted.lead_contacts, 1)
    assert.equal((await db.query(`SELECT 1 FROM lead_contacts WHERE user_id = 'anonym-gammal-session'`)).rows.length, 0)
    assert.equal((await db.query(`SELECT 1 FROM lead_contacts WHERE user_id = $1`, [id])).rows.length, 1)
    const { rows } = await db.query<{ convalidated: boolean }>(`SELECT convalidated FROM pg_constraint WHERE conname = 'lead_contacts_user_id_fkey'`)
    assert.equal(rows[0].convalidated, true)
  } finally {
    client.release()
  }
})

// ─── Gratiskrediter: e-posthash ────────────────────────────────────────────

test('E-posthash: HMAC med hemlig nyckel, äldre SHA-256-rad uppgraderas och spärrar fortfarande', async () => {
  const usage = load<typeof import('@/lib/usage')>('@/lib/usage')
  const hash = usage.freeCreditEmailHash('Gammal.Adress@example.se')
  assert.match(hash, /^h1:[0-9a-f]{64}$/)
  const { createHash } = await import('crypto')
  assert.notEqual(hash.slice(3), createHash('sha256').update('gammal.adress@example.se').digest('hex'))

  // Ett raderat konto från före HMAC lämnade en osaltad hash
  const legacy = createHash('sha256').update('gammal.adress@example.se').digest('hex')
  await db.query(`INSERT INTO free_credit_claims (email_hash, user_id) VALUES ($1, 'raderat-konto')`, [legacy])
  await createVerifiedUser(load<typeof AuthRoute>('@/app/api/auth/[...all]/route'), 'gammal.adress@example.se')
  const id = (await db.query<{ id: string }>(`SELECT id FROM users WHERE email = 'gammal.adress@example.se'`)).rows[0].id
  const denied = await usage.reserveUsage(id, 'emailGeneration')
  assert.equal(denied.ok, false)
  const { rows } = await db.query<{ email_hash: string }>(`SELECT email_hash FROM free_credit_claims WHERE user_id = 'raderat-konto' AND email_hash IN ($1, $2)`, [hash, legacy])
  assert.deepEqual(rows.map(r => r.email_hash), [hash])
})

// ─── Inventering av Places-härlett innehåll (skrivskyddad) ─────────────────

test('Places-inventering räknar sparade leads med och utan place_id utan att ändra något', async () => {
  const { countPlacesDerivedContent } = load<typeof import('@/lib/maintenance/placesInventory')>('@/lib/maintenance/placesInventory')
  const id = await userId()
  await db.query(`INSERT INTO lead_contacts (user_id, name, email, place_id, address) VALUES ($1, 'Från sökning', '', 'places/inv-1', 'Storgatan 1')`, [id])
  const client = await load<typeof Db>('@/lib/db').pool!.connect()
  try {
    const before = await db.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM lead_contacts')
    const counts = await countPlacesDerivedContent(client)
    assert.ok(counts.leadsWithPlaceId >= 1)
    assert.ok(counts.leadsWithPlacesAddressPhoneOrWebsite >= 1)
    assert.ok(counts.leadsWithoutPlaceId >= 1)
    assert.deepEqual((await db.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM lead_contacts')).rows, before.rows)
  } finally {
    client.release()
  }
})
