import './setup'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startTestDatabase, load, migrationSql, type TestDb } from './helpers'
import type * as AuthModule from '@/lib/auth'
import type * as BetterAuthMigration from 'better-auth/db/migration'

// Migreringarna i lib/db/migrations.json: ordning, idempotens och överensstämmelse med Better Auth.

let db: TestDb
let stopDb: () => Promise<void>
let auth: typeof AuthModule.auth

before(async () => {
  const testDb = await startTestDatabase()
  db = testDb.db
  stopDb = testDb.stop
  auth = load<typeof AuthModule>('@/lib/auth').auth
})
after(() => stopDb())

test('migreringarna kan köras om utan fel (idempotenta)', async () => {
  for (const sql of migrationSql()) await db.exec(sql)
})

test('databasschemat matchar det Better Auth förväntar sig', async () => {
  const { getMigrations } = load<typeof BetterAuthMigration>('better-auth/db/migration')
  const { toBeCreated, toBeAdded } = await getMigrations(auth.options)
  assert.deepEqual(toBeCreated.map(t => t.table), [])
  assert.deepEqual(toBeAdded.map(t => `${t.table}: ${Object.keys(t.fields).join(', ')}`), [])
})

test('abonnemang och förbrukning kräver ett befintligt konto och raderas med det', async () => {
  await assert.rejects(db.query(`INSERT INTO subscriptions (user_id) VALUES ('finns-inte')`))

  await db.query(`INSERT INTO users (id, name, email, "emailVerified") VALUES ('u-schema', '', 'schema@example.se', true)`)
  await db.query(`INSERT INTO subscriptions (user_id) VALUES ('u-schema')`)
  await db.query(`INSERT INTO usage_counters (user_id, period_start, leads_used) VALUES ('u-schema', to_timestamp(0), 3)`)
  await db.query(`DELETE FROM users WHERE id = 'u-schema'`)

  const { rows } = await db.query<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM subscriptions WHERE user_id = 'u-schema') + (SELECT COUNT(*) FROM usage_counters WHERE user_id = 'u-schema') AS n`
  )
  assert.equal(Number(rows[0].n), 0)
})

test('databasen avvisar ogiltiga planer och negativ förbrukning', async () => {
  await db.query(`INSERT INTO users (id, name, email, "emailVerified") VALUES ('u-check', '', 'check@example.se', true)`)
  await assert.rejects(db.query(`INSERT INTO subscriptions (user_id, plan_id) VALUES ('u-check', 'gratis-för-alltid')`))
  await assert.rejects(db.query(`INSERT INTO usage_counters (user_id, period_start, leads_used) VALUES ('u-check', to_timestamp(0), -1)`))
  await assert.rejects(db.query(`INSERT INTO usage_counters (user_id, period_start, credits_used) VALUES ('u-check', to_timestamp(0), -1)`))
})
