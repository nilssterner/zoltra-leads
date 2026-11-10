import './setup'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request, startTestDatabase, load, createVerifiedUser, type TestDb } from './helpers'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as QuotaRoute from '@/app/api/quota/route'
import type * as EnrollRoute from '@/app/api/sequences/[id]/enroll/route'
import type * as Usage from '@/lib/usage'
import type * as Plans from '@/lib/plans'

// Kreditsystemet: Free/Pro/Premium, kreditavdrag, återföring, samtidighet, sökgränser,
// periodåterställning, verifierad betalstatus, Free en gång per person och separation mellan konton.

let db: TestDb
let stopDb: () => Promise<void>
let usage: typeof Usage
let plans: typeof Plans
let quotaRoute: typeof QuotaRoute
let enroll: typeof EnrollRoute
let authRoute: typeof AuthRoute

const ids: Record<string, string> = {}
const cookies: Record<string, string> = {}

async function newUser(name: string) {
  cookies[name] = await createVerifiedUser(authRoute, `${name}@example.se`)
  ids[name] = (await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [`${name}@example.se`])).rows[0].id
  return ids[name]
}

const DAY = 24 * 60 * 60 * 1000

/** Simulerar ett verifierat, betalt abonnemang (så som Stripe-webhooks senare ska sätta det). */
async function setPaid(userId: string, planId: 'pro' | 'pro_max', periodStart: Date, opts: { status?: string; periodEnd?: Date } = {}) {
  await db.query(
    `UPDATE subscriptions SET plan_id = $2, status = $3, current_period_start = $4, current_period_end = $5 WHERE user_id = $1`,
    [userId, planId, opts.status ?? 'active', periodStart, opts.periodEnd ?? new Date(Date.now() + 30 * DAY)]
  )
}

async function setUsage(userId: string, periodStart: Date, credits: number, leads: number) {
  await db.query(
    `INSERT INTO usage_counters (user_id, period_start, credits_used, leads_used) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, period_start) DO UPDATE SET credits_used = $3, leads_used = $4`,
    [userId, periodStart, credits, leads]
  )
}

const FREE_PERIOD = new Date(0)

before(async () => {
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  usage = load('@/lib/usage')
  plans = load('@/lib/plans')
  quotaRoute = load('@/app/api/quota/route')
  enroll = load('@/app/api/sequences/[id]/enroll/route')
  authRoute = load('@/app/api/auth/[...all]/route')
  for (const name of ['fri', 'pro', 'premium', 'samtidig', 'annan']) await newUser(name)
  // Betalplanerna aktiveras bara i minnet för testerna – i appen är de avstängda tills Stripe finns
  plans.PLANS.pro.enabled = true
  plans.PLANS.pro_max.enabled = true
})
after(async () => {
  plans.PLANS.pro.enabled = false
  plans.PLANS.pro_max.enabled = false
  await stopDb()
})

// ─── Free ──────────────────────────────────────────────────────────────────

test('Free: 30 engångskrediter, högst 2 leadsökningar, 10 krediter per sökning och 1 per mejlgenerering', async () => {
  const id = ids.fri
  assert.equal((await usage.reserveUsage(id, 'leadSearch')).ok, true)
  assert.equal((await usage.reserveUsage(id, 'leadSearch')).ok, true)

  const third = await usage.reserveUsage(id, 'leadSearch')
  assert.equal(third.ok, false)
  assert.match((third as { error: string }).error, /alla 2 leadsökningar som ingår i Free\. Du kan fortfarande skapa mejlförslag/)

  for (let i = 0; i < 10; i++) assert.equal((await usage.reserveUsage(id, 'emailGeneration')).ok, true, `generering ${i + 1}`)
  const empty = await usage.reserveUsage(id, 'emailGeneration')
  assert.equal(empty.ok, false)
  assert.equal((empty as { error: string }).error, 'Dina krediter är slut. Free-planens krediter är engångskrediter och fylls inte på.')

  assert.deepEqual(await usage.getUserQuota(id), {
    planId: 'free', creditsUsed: 30, creditsLimit: 30, leadSearchesUsed: 2, leadSearchesLimit: 2,
  })
})

test('Free-krediterna återställs aldrig', async () => {
  const { periodStart } = await usage.getUserPlan(ids.fri)
  assert.equal(periodStart.getTime(), 0)
  assert.equal((await usage.getUserQuota(ids.fri)).creditsUsed, 30)
})

// ─── Pro och Premium ───────────────────────────────────────────────────────

test('Pro: 1 300 krediter och högst 100 leadsökningar per period', async () => {
  const period = new Date(Date.now() - 2 * DAY)
  await setPaid(ids.pro, 'pro', period)
  const quota = await usage.getUserQuota(ids.pro)
  assert.deepEqual(quota, { planId: 'pro', creditsUsed: 0, creditsLimit: 1300, leadSearchesUsed: 0, leadSearchesLimit: 100 })

  await setUsage(ids.pro, period, 990, 99)
  assert.equal((await usage.reserveUsage(ids.pro, 'leadSearch')).ok, true)
  const overLimit = await usage.reserveUsage(ids.pro, 'leadSearch')
  assert.equal(overLimit.ok, false)
  assert.match((overLimit as { error: string }).error, /alla 100 leadsökningar som ingår i Pro den här perioden/)
  assert.equal((await usage.reserveUsage(ids.pro, 'emailGeneration')).ok, true, 'krediter kan fortfarande användas till mejl')

  await setUsage(ids.pro, period, 1295, 10)
  const tooFew = await usage.reserveUsage(ids.pro, 'leadSearch')
  assert.equal((tooFew as { error: string }).error,
    'Det här kostar 10 krediter, men du har bara 5 krediter kvar. Du kan fortfarande skapa mejlförslag (1 kredit).')
})

test('Premium: 3 000 krediter och högst 200 leadsökningar per period', async () => {
  const period = new Date(Date.now() - DAY)
  await setPaid(ids.premium, 'pro_max', period)
  assert.deepEqual(await usage.getUserQuota(ids.premium),
    { planId: 'pro_max', creditsUsed: 0, creditsLimit: 3000, leadSearchesUsed: 0, leadSearchesLimit: 200 })

  await setUsage(ids.premium, period, 1990, 199)
  assert.equal((await usage.reserveUsage(ids.premium, 'leadSearch')).ok, true)
  assert.equal((await usage.reserveUsage(ids.premium, 'leadSearch')).ok, false)

  await setUsage(ids.premium, period, 3000, 0)
  const empty = await usage.reserveUsage(ids.premium, 'emailGeneration')
  assert.equal((empty as { error: string }).error, 'Dina krediter för den här perioden är slut. Nya krediter kommer när nästa betalda period börjar.')
})

test('ny betald period ger nya krediter utan överföring av outnyttjade', async () => {
  const oldPeriod = new Date(Date.now() - 35 * DAY)
  await setPaid(ids.pro, 'pro', oldPeriod, { periodEnd: new Date(Date.now() + DAY) })
  await setUsage(ids.pro, oldPeriod, 1000, 50)
  assert.equal((await usage.getUserQuota(ids.pro)).creditsUsed, 1000)

  const newPeriod = new Date(Date.now() - 1000)
  await setPaid(ids.pro, 'pro', newPeriod)
  assert.deepEqual(await usage.getUserQuota(ids.pro),
    { planId: 'pro', creditsUsed: 0, creditsLimit: 1300, leadSearchesUsed: 0, leadSearchesLimit: 100 })
})

test('betalplan gäller bara med verifierad aktiv status och pågående period – annars Free', async () => {
  const period = new Date(Date.now() - DAY)
  for (const status of ['past_due', 'canceled', 'incomplete']) {
    await setPaid(ids.premium, 'pro_max', period, { status })
    assert.equal((await usage.getUserPlan(ids.premium)).plan.id, 'free', status)
  }
  await setPaid(ids.premium, 'pro_max', period, { periodEnd: new Date(Date.now() - 1000) })
  assert.equal((await usage.getUserPlan(ids.premium)).plan.id, 'free', 'utgången period')

  await setPaid(ids.premium, 'pro_max', period)
  plans.PLANS.pro_max.enabled = false
  try {
    assert.equal((await usage.getUserPlan(ids.premium)).plan.id, 'free', 'plan avstängd i konfigurationen')
  } finally {
    plans.PLANS.pro_max.enabled = true
  }
  await db.query(`UPDATE subscriptions SET current_period_start = NULL WHERE user_id = $1`, [ids.premium])
  assert.equal((await usage.getUserPlan(ids.premium)).plan.id, 'free', 'saknad periodstart')
})

// ─── Reservation, återföring och samtidighet ───────────────────────────────

test('återföring ger tillbaka både krediter och sökning, men aldrig under noll', async () => {
  const id = ids.annan
  const reserved = await usage.reserveUsage(id, 'leadSearch')
  assert.ok(reserved.ok)
  assert.equal(reserved.quota.creditsUsed, 10)
  await usage.refundUsage(reserved.reservation)
  await usage.refundUsage(reserved.reservation)
  const quota = await usage.getUserQuota(id)
  assert.equal(quota.creditsUsed, 0)
  assert.equal(quota.leadSearchesUsed, 0)
})

test('samtidiga anrop överskrider aldrig sökgränsen eller kreditsaldot', async () => {
  const id = ids.samtidig
  const searches = await Promise.all(Array.from({ length: 10 }, () => usage.reserveUsage(id, 'leadSearch')))
  assert.equal(searches.filter(r => r.ok).length, 2)

  const mails = await Promise.all(Array.from({ length: 25 }, () => usage.reserveUsage(id, 'emailGeneration')))
  assert.equal(mails.filter(r => r.ok).length, 10)
  assert.deepEqual(await usage.getUserQuota(id),
    { planId: 'free', creditsUsed: 30, creditsLimit: 30, leadSearchesUsed: 2, leadSearchesLimit: 2 })
})

test('samtidiga sökningar på Pro med 15 krediter kvar ger exakt en godkänd', async () => {
  const period = new Date(Date.now() - DAY)
  await setPaid(ids.pro, 'pro', period)
  await setUsage(ids.pro, period, 1285, 0)
  const results = await Promise.all(Array.from({ length: 6 }, () => usage.reserveUsage(ids.pro, 'leadSearch')))
  assert.equal(results.filter(r => r.ok).length, 1)
  assert.equal((await usage.getUserQuota(ids.pro)).creditsUsed, 1295)
})

// ─── Konton ────────────────────────────────────────────────────────────────

test('förbrukning är separat per konto', async () => {
  assert.equal((await usage.getUserQuota(ids.annan)).creditsUsed, 0)
  assert.equal((await usage.getUserQuota(ids.fri)).creditsUsed, 30)
  const res = await quotaRoute.GET(request('/api/quota', { cookie: cookies.annan }))
  assert.equal((await res.json()).quota.creditsUsed, 0)
})

test('/api/quota visar krediter från databasen och ignorerar förfalskad kvotcookie', async () => {
  const forged = `zoltra_quota=${encodeURIComponent(JSON.stringify({ planId: 'pro_max', creditsUsed: 0, creditsLimit: 99999 }))}`
  const res = await quotaRoute.GET(request('/api/quota', { cookie: `${cookies.fri}; ${forged}` }))
  assert.deepEqual((await res.json()).quota, { planId: 'free', creditsUsed: 30, creditsLimit: 30, leadSearchesUsed: 2, leadSearchesLimit: 2 })
  assert.equal(res.cookies.get('zoltra_quota')?.value, '')
})

test('/api/quota visar bara för inloggade om AI-nyckeln finns, aldrig värdet', async () => {
  const saved = process.env.ANTHROPIC_API_KEY
  try {
    const res = await quotaRoute.GET(request('/api/quota', { cookie: cookies.annan }))
    const text = await res.clone().text()
    assert.equal((await res.json()).aiConfigured, true)
    assert.ok(saved && !text.includes(saved), 'nyckeln visas inte')
    process.env.ANTHROPIC_API_KEY = ' '
    assert.equal((await (await quotaRoute.GET(request('/api/quota', { cookie: cookies.annan }))).json()).aiConfigured, false)
    delete process.env.ANTHROPIC_API_KEY
    assert.equal((await (await quotaRoute.GET(request('/api/quota', { cookie: cookies.annan }))).json()).aiConfigured, false)
    // Utloggad: inget besked om konfigurationen
    assert.ok(!('aiConfigured' in await (await quotaRoute.GET(request('/api/quota'))).json()))
  } finally {
    process.env.ANTHROPIC_API_KEY = saved
  }
})

test('Free-krediter ges en gång per normaliserad e-postadress, även efter att kontot raderats', async () => {
  assert.equal(usage.normalizeEmail('Fri.Kund+nyhetsbrev@GoogleMail.com'), 'frikund@gmail.com')
  assert.equal(usage.normalizeEmail('Info+test@Foretag.se'), 'info@foretag.se')

  const first = await newUser('frikund')
  assert.equal((await usage.getUserQuota(first)).creditsLimit, 30)
  await db.query('DELETE FROM users WHERE id = $1', [first])

  const second = await newUser('frikund+igen')
  const quota = await usage.getUserQuota(second)
  assert.equal(quota.creditsLimit, 0)
  const denied = await usage.reserveUsage(second, 'emailGeneration')
  assert.equal((denied as { error: string }).error, 'Gratiskrediterna har redan använts för den här e-postadressen.')
})

test('uppföljningssekvenser kan inte startas (avstängt i första lanseringen)', async () => {
  const seq = (await db.query<{ id: string }>(
    `INSERT INTO sequences (user_id, name, steps) VALUES ($1, 'S', '[]') RETURNING id`, [ids.annan]
  )).rows[0].id
  const res = await enroll.POST(
    request(`/api/sequences/${seq}/enroll`, { body: { leadEmail: 'kund@example.se' }, cookie: cookies.annan }),
    { params: Promise.resolve({ id: seq }) }
  )
  assert.equal(res.status, 404)
})

test('databasfel ger fel – kostsamma anrop kan aldrig släppas igenom utan kontroll', async () => {
  await db.exec('ALTER TABLE usage_counters RENAME TO usage_counters_tillfalligt')
  try {
    await assert.rejects(usage.reserveUsage(ids.annan, 'leadSearch'))
    await assert.rejects(usage.checkAvailable(ids.annan, 'leadSearch'))
  } finally {
    await db.exec('ALTER TABLE usage_counters_tillfalligt RENAME TO usage_counters')
  }
})
