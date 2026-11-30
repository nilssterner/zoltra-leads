import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import MIGRATIONS from '../lib/db/migrations.json'
import { PROJECT_ROOT } from './helpers'
import { productionMigrationSql, PRODUCTION_REGISTERED } from '@/lib/maintenance/productionMigrations'

// Migreringsblocken för Production (docs/production-migrations.sql): aktuella, identitetslåsta, i ordning,
// idempotenta och utan påverkan på befintliga användare och mejlhistorik. Körs mot en kopia av Production-schemat
// i PGlite: de 16 registrerade migreringarna och lead_searches som finns utan registrering.

const file = (name: string) => readFileSync(path.join(PROJECT_ROOT, 'lib/db', name), 'utf8')

const WRONG_LEAD_SEARCHES = {
  columns: 'CREATE TABLE lead_searches (id UUID PRIMARY KEY, user_id TEXT)',
  type: file('lead-search-history-schema.sql').replace('contacts   JSONB', 'contacts   TEXT').replace(`DEFAULT '{}'::jsonb`, `DEFAULT '{}'`),
  cascade: file('lead-search-history-schema.sql').replace('REFERENCES users(id) ON DELETE CASCADE', 'REFERENCES users(id)'),
}

async function productionCopy({ leadSearches = 'file' }: { leadSearches?: 'file' | keyof typeof WRONG_LEAD_SEARCHES } = {}) {
  const db = await PGlite.create({ extensions: { pgcrypto } })
  const registered = (MIGRATIONS as string[]).slice(0, PRODUCTION_REGISTERED)
  for (const name of registered) await db.exec(file(name))
  await db.exec(`CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
  for (const name of registered) await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
  // lead_searches finns redan i Production utan registrering
  await db.exec(leadSearches === 'file' ? file('lead-search-history-schema.sql') : WRONG_LEAD_SEARCHES[leadSearches])
  await db.exec(`INSERT INTO users (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ('u1', 'Test', 'prod@example.se', true, now(), now())`)
  await db.exec(`INSERT INTO email_generations (user_id, form_data, result) VALUES ('u1', '{"prospectName":"Test"}', '{}')`)
  return db
}
const registeredNames = async (db: PGlite) => (await db.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY name')).rows.map(r => r.name)
const counts = async (db: PGlite) => (await db.query<{ u: number; e: number; f: string }>(
  `SELECT (SELECT count(*)::int FROM users) AS u, (SELECT count(*)::int FROM email_generations) AS e, (SELECT form_data::text FROM email_generations) AS f`)).rows[0]

test('docs/production-migrations.sql är aktuell (npm run db:production-sql) och innehåller de 9 saknade migreringarna i ordning', () => {
  const sql = readFileSync(path.join(PROJECT_ROOT, 'docs/production-migrations.sql'), 'utf8')
  assert.equal(sql, productionMigrationSql(), 'kör npm run db:production-sql')
  const pending = (MIGRATIONS as string[]).slice(PRODUCTION_REGISTERED)
  assert.equal(pending[0], 'lead-search-history-schema.sql')
  assert.equal(pending.at(-1), 'scb-workplace-check-schema.sql')
  assert.deepEqual(Array.from(sql.matchAll(/^-- \d+\. (\S+)$/gm)).map(m => m[1]), pending)
  assert.equal(pending.length, 9)
  assert.ok(!/\b(DROP\s+(TABLE|COLUMN|INDEX|SCHEMA)|TRUNCATE|DELETE\s+FROM)\b/i.test(sql), 'inga destruktiva operationer')
  assert.match(sql, /br-bitter-cake-b91gx9ub/)
  assert.ok(!sql.includes('br-broad-lake-b9847l48'), 'aldrig Preview-grenen')
})

test('Production-blocken: stoppas utan Neon Production-identitet; annars körs och registreras allt en gång, data orörda', async () => {
  const db = await productionCopy()
  const before = await registeredNames(db)
  const original = await counts(db)
  // PGlite har ingen Neon-identitet: första blocket avbryts och inget ändras
  await assert.rejects(db.exec(productionMigrationSql()), /Inte Neon Production/)
  assert.deepEqual(await registeredNames(db), before)
  assert.equal((await db.query<{ t: string | null }>(`SELECT to_regclass('public.contact_suppressions') AS t`)).rows[0].t, null)
  // Utan identitetskontrollen (bara i testet): alla 9 körs och registreras
  await db.exec(productionMigrationSql({ identityCheck: false }))
  assert.deepEqual(await registeredNames(db), [...MIGRATIONS as string[]].sort())
  for (const t of ['contact_suppressions', 'suppression_state', 'suppression_audit', 'scb_workplace_checks', 'intro_offer_claims']) {
    assert.ok((await db.query<{ t: string | null }>(`SELECT to_regclass('public.${t}') AS t`)).rows[0].t, t)
  }
  assert.deepEqual(await counts(db), original, 'användare och mejlhistorik är orörda')
  // Igen: redan registrerade hoppas över
  await db.exec(productionMigrationSql({ identityCheck: false }))
  assert.equal((await registeredNames(db)).length, (MIGRATIONS as string[]).length)
  await db.close()
})

test('Production-blocken: lead_searches med fel kolumner, typer eller nycklar stoppar; befintliga objekt och fel ordning stoppar', async () => {
  for (const variant of Object.keys(WRONG_LEAD_SEARCHES) as (keyof typeof WRONG_LEAD_SEARCHES)[]) {
    const wrong = await productionCopy({ leadSearches: variant })
    await assert.rejects(wrong.exec(productionMigrationSql({ identityCheck: false })), /lead_searches finns men stämmer inte med migreringen/, variant)
    assert.equal((await registeredNames(wrong)).length, PRODUCTION_REGISTERED, variant)
    await wrong.close()
  }

  // En tabell eller kolumn som redan finns utan registrering hoppas inte över tyst
  const existing = await productionCopy()
  await existing.exec('CREATE TABLE contact_suppressions (value_hash TEXT PRIMARY KEY)')
  // Blocken körs ett i taget, som i Neon SQL Editor
  const steps = productionMigrationSql({ identityCheck: false }).split(/\n(?=-- \d+\. )/).slice(1)
  for (const step of steps.slice(0, 2)) await existing.exec(step)
  await assert.rejects(existing.exec(steps[2]), /contact_suppressions finns redan utan registrering/)
  const names = await registeredNames(existing)
  assert.ok(names.includes('intro-offer-schema.sql') && !names.includes('contact-suppression-schema.sql'), 'blocken före stoppet är körda, inget därefter')
  await existing.close()
  const column = await productionCopy()
  await column.exec('ALTER TABLE lead_contacts ADD COLUMN industry TEXT')
  await assert.rejects(column.exec(productionMigrationSql({ identityCheck: false })), /lead_contacts\.industry finns redan utan registrering/)
  await column.close()

  const db = await productionCopy()
  const blocks = productionMigrationSql({ identityCheck: false }).split(/\n(?=-- \d+\. )/).slice(1)
  // Block 2 (intro-offer) före block 1 (lead-search-history): avbryts
  await assert.rejects(db.exec(blocks[1]), /Föregående migrering lead-search-history-schema.sql är inte registrerad/)
  assert.equal((await registeredNames(db)).length, PRODUCTION_REGISTERED)
  await db.close()
})
