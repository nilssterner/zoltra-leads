import { fetchCalls, sentEmails } from './setup'
import { test, before, after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { request, startTestDatabase, load, createVerifiedUser, type TestDb } from './helpers'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as AuthEmail from '@/lib/mail/authEmail'

// Produktion utan mejltjänst (RESEND_API_KEY/AUTH_EMAIL_FROM saknas): registrering och mejlutskick stoppas innan
// något skapas, och inget svar påstår att ett mejl har skickats. Inga riktiga mejl eller externa anrop.

let db: TestDb
let stopDb: () => Promise<void>
let authRoute: typeof AuthRoute
let authEmail: typeof AuthEmail
const saved = { NODE_ENV: process.env.NODE_ENV, RESEND_API_KEY: process.env.RESEND_API_KEY, AUTH_EMAIL_FROM: process.env.AUTH_EMAIL_FROM }
const env = process.env as Record<string, string | undefined>

before(async () => {
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  authRoute = load('@/app/api/auth/[...all]/route')
  authEmail = load('@/lib/mail/authEmail')
})
after(() => stopDb())
afterEach(() => { for (const [key, value] of Object.entries(saved)) env[key] = value })

/** Produktion där en eller båda mejlvariablerna saknas. */
function productionWithoutEmail(missing: 'RESEND_API_KEY' | 'AUTH_EMAIL_FROM' | 'båda' = 'båda') {
  env.NODE_ENV = 'production'
  if (missing !== 'AUTH_EMAIL_FROM') delete env.RESEND_API_KEY
  if (missing !== 'RESEND_API_KEY') delete env.AUTH_EMAIL_FROM
}

const signUp = (email: string) =>
  authRoute.POST(request('/api/auth/sign-up/email', { body: { email, password: 'säkert-lösenord-123', name: '' } }))
const count = async (sql: string, params: unknown[]) => Number((await db.query<{ n: string }>(sql, params)).rows[0].n)

test('mejltjänsten räknas som tillgänglig bara när båda variablerna finns i produktion', () => {
  assert.equal(authEmail.authEmailAvailable(), true, 'testmiljön har mejlvariabler')
  for (const missing of ['RESEND_API_KEY', 'AUTH_EMAIL_FROM', 'båda'] as const) {
    productionWithoutEmail(missing)
    assert.equal(authEmail.authEmailAvailable(), false, missing)
    for (const [key, value] of Object.entries(saved)) env[key] = value
  }
  env.NODE_ENV = 'development'
  delete env.RESEND_API_KEY
  assert.equal(authEmail.authEmailAvailable(), true, 'lokalt visas mejlen i testinkorgen')
})

test('registrering stoppas innan konto, abonnemang eller villkorsrader skapas', async () => {
  productionWithoutEmail()
  const mailsBefore = sentEmails.length
  const res = await signUp('stoppad@example.se')
  assert.equal(res.status, 503)
  const body = await res.json()
  assert.equal(body.code, 'REGISTRATION_UNAVAILABLE')
  assert.match(body.message, /Registreringen är tillfälligt stängd/)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = $1', ['stoppad@example.se']), 0)
  assert.equal(await count(`SELECT COUNT(*) AS n FROM subscriptions s JOIN users u ON u.id = s.user_id WHERE u.email = $1`, ['stoppad@example.se']), 0)
  assert.equal(await count('SELECT COUNT(*) AS n FROM terms_acceptances WHERE user_id NOT IN (SELECT id FROM users)', []), 0)
  assert.equal(sentEmails.length, mailsBefore)
})

test('registrering med en redan registrerad adress får samma besked, inte ett påstått mejl', async () => {
  await createVerifiedUser(authRoute, 'finns@example.se')
  productionWithoutEmail('AUTH_EMAIL_FROM')
  const res = await signUp('finns@example.se')
  assert.equal(res.status, 503)
  assert.equal((await res.json()).code, 'REGISTRATION_UNAVAILABLE')
})

test('glömt lösenord och ny verifieringslänk svarar att mejl inte kan skickas', async () => {
  await createVerifiedUser(authRoute, 'aterstall@example.se')
  productionWithoutEmail()
  const mailsBefore = sentEmails.length
  for (const [path, body] of [
    ['/api/auth/request-password-reset', { email: 'aterstall@example.se', redirectTo: '/aterstall-losenord' }],
    ['/api/auth/send-verification-email', { email: 'aterstall@example.se' }],
  ] as const) {
    const res = await authRoute.POST(request(path, { body }))
    assert.equal(res.status, 503, path)
    assert.equal((await res.json()).code, 'EMAIL_UNAVAILABLE', path)
  }
  assert.equal(sentEmails.length, mailsBefore)
  assert.equal(await count(`SELECT COUNT(*) AS n FROM verifications WHERE identifier LIKE 'reset-password:%'`, []), 0, 'ingen återställningslänk skapad')
})

test('overifierad inloggning utan mejltjänst lovar ingen ny länk; verifierade konton loggar in som vanligt', async () => {
  await createVerifiedUser(authRoute, 'verifierad@example.se')
  const unverified = await signUp('overifierad@example.se')
  assert.equal(unverified.status, 200)
  productionWithoutEmail()
  const signIn = (email: string) =>
    authRoute.POST(request('/api/auth/sign-in/email', { body: { email, password: 'säkert-lösenord-123' } }))

  const blocked = await signIn('overifierad@example.se')
  assert.equal(blocked.status, 403)
  const body = await blocked.json()
  assert.equal(body.code, 'EMAIL_UNAVAILABLE')
  assert.match(body.message, /kan inte skicka en ny bekräftelselänk/)

  const ok = await signIn('verifierad@example.se')
  assert.equal(ok.status, 200, 'verifierade konton påverkas inte')
})

test('med mejltjänsten konfigurerad fungerar registreringen som förut', async () => {
  const mailsBefore = sentEmails.length
  const callsBefore = fetchCalls.length
  const res = await signUp('fungerar@example.se')
  assert.equal(res.status, 200)
  assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE email = $1', ['fungerar@example.se']), 1)
  assert.ok(sentEmails.length > mailsBefore, 'verifieringsmejlet skickas (fångas lokalt)')
  assert.equal(fetchCalls.length, callsBefore, 'inga externa anrop utöver det fångade mejlet')
})
