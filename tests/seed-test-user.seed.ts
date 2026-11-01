import { sentEmails } from './setup'
import { randomBytes, createHash } from 'crypto'
import { writeFileSync, mkdirSync } from 'fs'
import path from 'path'
import { Pool } from 'pg'
import { request, cookiesFrom, verificationLink, load } from './helpers'
import type * as AuthRoute from '@/app/api/auth/[...all]/route'
import type * as Usage from '@/lib/usage'

// Skapar (eller återskapar) ett verifierat Free-testkonto med 30 krediter i den LOKALA utvecklingsdatabasen.
//   npm run testkonto     (kräver att npm run db:start är igång)
// Kontot skapas via Better Auths vanliga registrering och e-postverifiering – inga kontroller kringgås.
// Adressen till databasen är fast och läses aldrig från miljön: produktion kan inte nås härifrån.
// Inloggningsuppgifterna sparas i .local-db/testkonto.txt (gitignorerad, endast läsbar för dig).

const DEV_URL = 'postgres://zoltra:zoltra_local@127.0.0.1:54329/zoltra_dev?sslmode=disable'
const EMAIL = 'testkonto@example.se'
const CREDENTIALS_FILE = path.resolve(__dirname, '..', '..', '.local-db', 'testkonto.txt')

async function main() {
  const pool = new Pool({ connectionString: DEV_URL, max: 1 })
  const { rows } = await pool.query<{ db: string; port: number }>('SELECT current_database() AS db, inet_server_port() AS port')
  if (rows[0].db !== 'zoltra_dev' || rows[0].port !== 54329) throw new Error('Fel databas – avbryter')

  // Ta bort ett tidigare testkonto, inklusive dess registrering av gratiskrediter, så att det får 30 nya
  const emailHash = createHash('sha256').update(EMAIL).digest('hex')
  await pool.query('DELETE FROM free_credit_claims WHERE user_id IN (SELECT id FROM users WHERE email = $1) OR email_hash = $2', [EMAIL, emailHash])
  await pool.query('DELETE FROM users WHERE email = $1', [EMAIL])

  process.env.DATABASE_URL = DEV_URL
  const authRoute = load<typeof AuthRoute>('@/app/api/auth/[...all]/route')
  const usage = load<typeof Usage>('@/lib/usage')
  const ip = `10.250.${randomBytes(1)[0]}.${randomBytes(1)[0] || 1}`
  const password = randomBytes(18).toString('base64url')

  // Vanlig registrering → verifieringslänk (fångas lokalt, skickas aldrig) → verifiering
  const signUp = await authRoute.POST(request('/api/auth/sign-up/email', { body: { email: EMAIL, password, name: 'Testkonto' }, ip }))
  if (!signUp.ok) throw new Error(`Registreringen misslyckades: ${signUp.status} ${await signUp.text()}`)
  const mail = sentEmails.find(m => m.to === EMAIL)
  if (!mail) throw new Error('Ingen verifieringslänk skapades')
  const link = new URL(verificationLink(mail.text))
  const verified = await authRoute.GET(request(link.pathname + link.search, { ip }))
  if (!cookiesFrom(verified).includes('zoltra.session_token')) throw new Error('Verifieringen misslyckades')

  const user = await pool.query<{ id: string; emailVerified: boolean }>('SELECT id, "emailVerified" FROM users WHERE email = $1', [EMAIL])
  const quota = await usage.getUserQuota(user.rows[0].id)
  if (!user.rows[0].emailVerified || quota.planId !== 'free' || quota.creditsLimit !== 30 || quota.creditsUsed !== 0) {
    throw new Error(`Oväntat kontoläge: ${JSON.stringify(quota)}`)
  }

  // Logga ut sessionen från verifieringen – du loggar in själv i webbläsaren
  await pool.query('DELETE FROM sessions WHERE "userId" = $1', [user.rows[0].id])

  mkdirSync(path.dirname(CREDENTIALS_FILE), { recursive: true })
  writeFileSync(CREDENTIALS_FILE, `E-post: ${EMAIL}\nLösenord: ${password}\n`, { mode: 0o600 })

  console.log(`Testkonto klart: ${EMAIL} (Free, 30 krediter, verifierad e-post)`)
  console.log(`Lösenordet finns i ${path.relative(process.cwd(), CREDENTIALS_FILE)}`)

  await load<{ pool: Pool | null }>('@/lib/db').pool?.end()
  await pool.end()
}

main().catch(err => {
  console.error(`Kunde inte skapa testkontot: ${err instanceof Error ? err.message : err}`)
  process.exit(1)
})
