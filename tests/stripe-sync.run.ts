import Module from 'module'
import path from 'path'
import type * as Sync from '@/lib/billing/sync'
import type * as Db from '@/lib/db'
import type * as Config from '@/lib/billing/config'

// Synkroniserar missade Stripe-händelser (TESTLÄGE) till den LOKALA utvecklingsdatabasen.
//   npm run stripe:sync              händelser från de senaste 7 dygnen
//   npm run stripe:sync -- --days 30
// Kräver en testnyckel (sk_test_ eller rk_test_) i .env.local. Databasadressen är fast: produktion kan inte nås härifrån.

const DEV_URL = 'postgres://zoltra:zoltra_local@127.0.0.1:54329/zoltra_dev?sslmode=disable'
const root = path.resolve(__dirname, '..')
const loader = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string }
const original = loader._resolveFilename
loader._resolveFilename = (request, ...rest) => original(request.startsWith('@/') ? path.join(root, request.slice(2)) : request, ...rest)

async function main() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require('fs') as typeof import('fs')
  const env = Object.fromEntries(fs.readFileSync(path.resolve(root, '..', '.env.local'), 'utf8').split('\n')
    .filter(l => /^[A-Z_]+=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }))
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_PRICE_PRO', 'STRIPE_PRICE_PREMIUM']) process.env[key] = env[key]
  if (!/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? '')) throw new Error('Avbryter: STRIPE_SECRET_KEY är inte en testnyckel')
  process.env.DATABASE_URL = DEV_URL

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { syncStripeEvents } = require('@/lib/billing/sync') as typeof Sync
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pool } = require('@/lib/db') as typeof Db
  const days = Number(process.argv[process.argv.indexOf('--days') + 1]) || 7
  // Samma klient som appen (bara testnycklar godtas utanför produktion)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const stripe = (require('@/lib/billing/config') as typeof Config).getStripe()
  if (!stripe) throw new Error('Stripe är inte konfigurerat')
  console.log('Resultat:', await syncStripeEvents(stripe, Math.floor(Date.now() / 1000) - days * 86400))
  await pool?.end()
}

main().catch(err => { console.error('Fel:', err.message); process.exit(1) })
