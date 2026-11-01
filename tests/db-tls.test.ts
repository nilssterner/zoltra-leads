import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './helpers'
import type * as DbModule from '@/lib/db'

// Egen testfil (egen process) eftersom poolen skapas när modulen laddas.
// Ingen anslutning öppnas – endast konfigurationen kontrolleras.
test('B13: databaspoolen verifierar TLS-certifikat', async () => {
  process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:1/test'
  const { pool } = load<typeof DbModule>('@/lib/db')
  assert.ok(pool)
  const { ssl } = (pool as unknown as { options: { ssl: { rejectUnauthorized?: boolean } } }).options
  assert.equal(ssl.rejectUnauthorized, true)
  await pool.end()
})
