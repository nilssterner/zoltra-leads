import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import MIGRATIONS from '../lib/db/migrations.json'
import { PROJECT_ROOT } from './helpers'
import { productionMigrationSql, PRODUCTION_REGISTERED, LAUNCH_BATCH_END, laterMigrationFiles, migrationFileSql } from '@/lib/maintenance/productionMigrations'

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
  const pending = (MIGRATIONS as string[]).slice(PRODUCTION_REGISTERED, LAUNCH_BATCH_END)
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
  assert.deepEqual(await registeredNames(db), (MIGRATIONS as string[]).slice(0, LAUNCH_BATCH_END).sort())
  for (const t of ['contact_suppressions', 'suppression_state', 'suppression_audit', 'scb_workplace_checks', 'intro_offer_claims']) {
    assert.ok((await db.query<{ t: string | null }>(`SELECT to_regclass('public.${t}') AS t`)).rows[0].t, t)
  }
  assert.deepEqual(await counts(db), original, 'användare och mejlhistorik är orörda')
  // Igen: redan registrerade hoppas över
  await db.exec(productionMigrationSql({ identityCheck: false }))
  assert.equal((await registeredNames(db)).length, LAUNCH_BATCH_END)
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

// ─── Migrering 26: aviseringar för billing_reviews (separata block för Preview och Production) ─────────────

const NOTIFY = 'billing-review-notify-schema.sql'
const AUDIT = 'billing-review-audit-schema.sql'
const SUBSCRIPTION = 'billing-review-subscription-schema.sql'
const SCB_RETENTION = 'scb-retention-schema.sql'

/** Databas med lanseringsomgångens 25 migreringar registrerade och en befintlig granskningsrad */
async function launchedCopy() {
  const db = await PGlite.create({ extensions: { pgcrypto } })
  const launched = (MIGRATIONS as string[]).slice(0, LAUNCH_BATCH_END)
  for (const name of launched) await db.exec(file(name))
  await db.exec(`CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
  for (const name of launched) await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name])
  await db.exec(`INSERT INTO users (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ('u1', 'Test', 'prod@example.se', true, now(), now())`)
  await db.exec(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, amount, currency, created_at) VALUES ('evt_gammal', 'charge.refunded', 'u1', 89900, 'sek', '2026-11-01')`)
  return db
}
const reviewRows = async (db: PGlite) => (await db.query<Record<string, unknown>>(
  `SELECT stripe_event_id, type, user_id, amount, currency, created_at, resolved_at FROM billing_reviews ORDER BY id`)).rows

test('migrering 26: genererade block är aktuella, ett per miljö, med rätt identitet och utan destruktiva operationer', () => {
  const later = laterMigrationFiles()
  assert.deepEqual(later.map(m => m.file), [NOTIFY, AUDIT, SUBSCRIPTION, SCB_RETENTION])
  assert.equal((MIGRATIONS as string[]).indexOf(NOTIFY), LAUNCH_BATCH_END)
  const preview = readFileSync(path.join(PROJECT_ROOT, later[0].preview), 'utf8')
  const production = readFileSync(path.join(PROJECT_ROOT, later[0].production), 'utf8')
  assert.equal(preview, migrationFileSql('preview', NOTIFY), 'kör npm run db:production-sql')
  assert.equal(production, migrationFileSql('production', NOTIFY), 'kör npm run db:production-sql')
  assert.match(preview, /br-broad-lake-b9847l48/)
  assert.ok(!preview.includes('br-bitter-cake-b91gx9ub'), 'Preview-blocket godtar aldrig Production-grenen')
  assert.match(production, /br-bitter-cake-b91gx9ub/)
  assert.ok(!production.includes('br-broad-lake-b9847l48'), 'Production-blocket godtar aldrig Preview-grenen')
  for (const sql of [preview, production]) {
    assert.ok(!/\b(DROP\s+(TABLE|COLUMN|INDEX|SCHEMA|CONSTRAINT)|TRUNCATE|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i.test(sql))
    assert.match(sql, /Föregående migrering scb-workplace-check-schema\.sql är inte registrerad/)
  }
  assert.ok(!productionMigrationSql().includes(NOTIFY), 'lanseringsomgångens fil är oförändrad')
})

test('migrering 26: stoppas utan rätt identitet; annars nya kolumner, befintliga rader orörda och ingen avisering i efterhand', async () => {
  const db = await launchedCopy()
  const before = await reviewRows(db)
  await assert.rejects(db.exec(migrationFileSql('preview', NOTIFY)), /Inte Neon Preview/)
  await assert.rejects(db.exec(migrationFileSql('production', NOTIFY)), /Inte Neon Production/)
  assert.equal((await registeredNames(db)).length, LAUNCH_BATCH_END)

  await db.exec(migrationFileSql('preview', NOTIFY, { identityCheck: false }))
  assert.equal((await registeredNames(db)).length, LAUNCH_BATCH_END + 1)
  assert.deepEqual(await reviewRows(db), before, 'befintliga rader och historik oförändrade')
  const old = (await db.query<{ notify: boolean | null; admin_sent_at: Date | null }>(`SELECT notify, admin_sent_at FROM billing_reviews WHERE stripe_event_id = 'evt_gammal'`)).rows[0]
  assert.deepEqual(old, { notify: null, admin_sent_at: null }, 'befintliga rader aviseras inte i efterhand')
  // Webhookens befintliga INSERT-sats fungerar oförändrad och nya rader aviseras
  await db.exec(`INSERT INTO billing_reviews (stripe_event_id, type, user_id) VALUES ('evt_ny', 'billing_country', 'u1') ON CONFLICT (stripe_event_id) DO NOTHING`)
  assert.equal((await db.query<{ notify: boolean }>(`SELECT notify FROM billing_reviews WHERE stripe_event_id = 'evt_ny'`)).rows[0].notify, true)
  const nullable = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM information_schema.columns
    WHERE table_name = 'billing_reviews' AND is_nullable = 'YES' AND column_name ~ '^(notify|(admin|customer|escalation)_(claimed_at|sent_at|attempts))$'`)
  assert.equal(nullable.rows[0].n, 10)
  // Idempotent: en andra körning hoppas över
  await db.exec(migrationFileSql('preview', NOTIFY, { identityCheck: false }))
  assert.equal((await registeredNames(db)).length, LAUNCH_BATCH_END + 1)
})

test('migrering 26: saknad föregående migrering eller redan befintlig kolumn stoppar utan ändringar', async () => {
  const missing = await launchedCopy()
  await missing.exec(`DELETE FROM schema_migrations WHERE name = 'scb-workplace-check-schema.sql'`)
  await assert.rejects(missing.exec(migrationFileSql('preview', NOTIFY, { identityCheck: false })), /Föregående migrering scb-workplace-check-schema\.sql/)
  const column = await launchedCopy()
  await column.exec('ALTER TABLE billing_reviews ADD COLUMN admin_sent_at TEXT')
  await assert.rejects(column.exec(migrationFileSql('production', NOTIFY, { identityCheck: false })), /billing_reviews\.admin_sent_at finns redan utan registrering/)
  assert.ok(!(await registeredNames(column)).includes(NOTIFY))
  const cols = await column.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'billing_reviews' AND column_name = 'notify'`)
  assert.equal(cols.rows.length, 0, 'blocket rullades tillbaka')
})

test('migrering 26: reservation med lease – ett avbrutet utskick blir aldrig "skickat" och kan tas över efter lease-tiden', async () => {
  const db = await launchedCopy()
  await db.exec(migrationFileSql('preview', NOTIFY, { identityCheck: false }))
  await db.exec(`INSERT INTO billing_reviews (stripe_event_id, type, user_id) VALUES ('evt_lease', 'billing_country', 'u1')`)
  // Atomisk reservation: bara ett utskick åt gången, och en reservation äldre än 10 minuter får tas över
  const claim = async () => (await db.query(`UPDATE billing_reviews SET admin_claimed_at = now(), admin_attempts = COALESCE(admin_attempts, 0) + 1
    WHERE stripe_event_id = 'evt_lease' AND notify IS TRUE AND admin_sent_at IS NULL
      AND (admin_claimed_at IS NULL OR admin_claimed_at < now() - interval '10 minutes') RETURNING id`)).rows.length
  assert.equal(await claim(), 1)
  assert.equal(await claim(), 0, 'samtidigt utskick reserverar inte samma rad')
  // Serveravbrott: admin_sent_at sattes aldrig. Efter lease-tiden görs ett nytt försök.
  await db.exec(`UPDATE billing_reviews SET admin_claimed_at = now() - interval '11 minutes' WHERE stripe_event_id = 'evt_lease'`)
  assert.equal(await claim(), 1)
  await db.exec(`UPDATE billing_reviews SET admin_sent_at = now() WHERE stripe_event_id = 'evt_lease'`)
  await db.exec(`UPDATE billing_reviews SET admin_claimed_at = now() - interval '11 minutes' WHERE stripe_event_id = 'evt_lease'`)
  assert.equal(await claim(), 0, 'ett bekräftat utskick skickas aldrig igen')
  assert.equal((await db.query<{ a: number }>(`SELECT admin_attempts AS a FROM billing_reviews WHERE stripe_event_id = 'evt_lease'`)).rows[0].a, 2)
})

// ─── Migrering 27: revisionssäker hantering av billing_reviews ─────────────────────────────────────────────

test('migrering 27: genererade block per miljö är aktuella, identitetslåsta och kräver migrering 26', async () => {
  const m = laterMigrationFiles().find(x => x.file === AUDIT)!
  for (const target of ['preview', 'production'] as const) {
    const sql = readFileSync(path.join(PROJECT_ROOT, m[target]), 'utf8')
    assert.equal(sql, migrationFileSql(target, AUDIT), 'kör npm run db:production-sql')
    assert.match(sql, /Föregående migrering billing-review-notify-schema\.sql är inte registrerad/)
    assert.ok(!/\b(DROP\s+(TABLE|COLUMN|INDEX|SCHEMA|TRIGGER|FUNCTION)|TRUNCATE|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i.test(sql))
    assert.equal(sql.includes('br-broad-lake-b9847l48'), target === 'preview')
    assert.equal(sql.includes('br-bitter-cake-b91gx9ub'), target === 'production')
  }
  const db = await launchedCopy()
  await assert.rejects(db.exec(migrationFileSql('preview', AUDIT, { identityCheck: false })), /Föregående migrering billing-review-notify-schema\.sql/)
  await db.exec(migrationFileSql('preview', NOTIFY, { identityCheck: false }))
  await assert.rejects(db.exec(migrationFileSql('preview', AUDIT)), /Inte Neon Preview/)
  await assert.rejects(db.exec(migrationFileSql('production', AUDIT)), /Inte Neon Production/)
  assert.ok(!(await registeredNames(db)).includes(AUDIT))
})

test('migrering 27: befintliga rader orörda; beslut och Stripe-verifiering är konsekventa och oföränderliga; auditloggen kan bara läggas till', async () => {
  const db = await launchedCopy()
  await db.exec(migrationFileSql('preview', NOTIFY, { identityCheck: false }))
  const before = await reviewRows(db)
  await db.exec(migrationFileSql('preview', AUDIT, { identityCheck: false }))
  await db.exec(migrationFileSql('preview', AUDIT, { identityCheck: false }))
  assert.equal((await registeredNames(db)).length, LAUNCH_BATCH_END + 2, 'en andra körning hoppas över')
  assert.deepEqual(await reviewRows(db), before)
  assert.equal((await db.query<{ decision: string | null }>(`SELECT decision FROM billing_reviews WHERE stripe_event_id = 'evt_gammal'`)).rows[0].decision, null)

  await db.exec(`INSERT INTO billing_reviews (stripe_event_id, type, user_id) VALUES ('evt_a', 'billing_country', 'u1'), ('evt_r', 'billing_country', 'u1')`)
  const fails = (sql: string, re: RegExp) => assert.rejects(db.exec(sql), re, sql)
  const A1 = '00000000-0000-4000-8000-000000000001', A2 = '00000000-0000-4000-8000-000000000002', A3 = '00000000-0000-4000-8000-000000000003'
  // Ogiltiga beslut
  await fails(`UPDATE billing_reviews SET decision = 'ok', decided_at = now(), decided_by = 'admin', decision_audit_id = '${A1}' WHERE stripe_event_id = 'evt_a'`, /billing_reviews_decision_check/)
  await fails(`UPDATE billing_reviews SET decision = 'approved' WHERE stripe_event_id = 'evt_a'`, /billing_reviews_decision_fields_check/)
  // Godkänt: kan inte ändras och kan inte få Stripe-verifiering
  await db.exec(`UPDATE billing_reviews SET decision = 'approved', decided_at = now(), decided_by = 'admin', decision_audit_id = '${A1}' WHERE stripe_event_id = 'evt_a'`)
  await fails(`UPDATE billing_reviews SET decision = 'rejected' WHERE stripe_event_id = 'evt_a'`, /Beslutet i billing_reviews kan inte ändras/)
  await fails(`UPDATE billing_reviews SET stripe_verified_at = now(), stripe_verified_by = 'admin', stripe_verified_audit_id = '${A2}' WHERE stripe_event_id = 'evt_a'`, /billing_reviews_stripe_verified_check/)
  // Avvisat: Stripe-verifiering en gång, sedan oföränderlig
  await fails(`UPDATE billing_reviews SET stripe_verified_at = now(), stripe_verified_by = 'admin', stripe_verified_audit_id = '${A2}' WHERE stripe_event_id = 'evt_r'`, /billing_reviews_stripe_verified_check/)
  await db.exec(`UPDATE billing_reviews SET decision = 'rejected', decided_at = now(), decided_by = 'admin', decision_audit_id = '${A2}' WHERE stripe_event_id = 'evt_r'`)
  await db.exec(`UPDATE billing_reviews SET stripe_verified_at = now(), stripe_verified_by = 'admin', stripe_verified_audit_id = '${A3}' WHERE stripe_event_id = 'evt_r'`)
  await fails(`UPDATE billing_reviews SET stripe_verified_at = NULL, stripe_verified_by = NULL, stripe_verified_audit_id = NULL WHERE stripe_event_id = 'evt_r'`, /Stripe-verifieringen i billing_reviews kan inte ändras/)
  // Kontoradering (ON DELETE SET NULL) fungerar fortfarande för beslutade ärenden
  await db.exec(`DELETE FROM users WHERE id = 'u1'`)
  assert.equal((await db.query(`SELECT 1 FROM billing_reviews WHERE user_id IS NULL AND decision IS NOT NULL`)).rows.length, 2)

  // Auditlogg: pending → ok en gång; inga ändringar därefter och ingen radering
  await db.exec(`INSERT INTO billing_review_audit (audit_id, review_id, admin_user_id, action, environment) VALUES ('${A1}', 1, 'admin', 'approve', 'preview')`)
  await fails(`INSERT INTO billing_review_audit (audit_id, review_id, admin_user_id, action, environment) VALUES ('${A2}', 1, 'admin', 'refund', 'preview')`, /check/i)
  await fails(`UPDATE billing_review_audit SET result = 'ok' WHERE audit_id = '${A1}'`, /check/i)
  await db.exec(`UPDATE billing_review_audit SET result = 'ok', finished_at = now() WHERE audit_id = '${A1}'`)
  await fails(`UPDATE billing_review_audit SET result = 'failed' WHERE audit_id = '${A1}'`, /kan bara avsluta en pågående rad/)
  await fails(`DELETE FROM billing_review_audit WHERE audit_id = '${A1}'`, /kan inte raderas/)
})

// ─── Migrering 28: granskningsärenden per abonnemang och retry_notify ──────────────────────────────────────

test('migrering 28: block per miljö är aktuella och identitetslåsta, kräver 27, rör inga befintliga rader och kan köras igen', async () => {
  const m = laterMigrationFiles().find(x => x.file === SUBSCRIPTION)!
  for (const target of ['preview', 'production'] as const) {
    const sql = readFileSync(path.join(PROJECT_ROOT, m[target]), 'utf8')
    assert.equal(sql, migrationFileSql(target, SUBSCRIPTION), 'kör npm run db:production-sql')
    assert.match(sql, /Föregående migrering billing-review-audit-schema\.sql är inte registrerad/)
    assert.ok(!/\b(DROP\s+(TABLE|COLUMN|INDEX|SCHEMA|TRIGGER|FUNCTION)|TRUNCATE|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i.test(sql))
    assert.equal(sql.includes('br-broad-lake-b9847l48'), target === 'preview')
    assert.equal(sql.includes('br-bitter-cake-b91gx9ub'), target === 'production')
  }
  const db = await launchedCopy()
  await db.exec(migrationFileSql('preview', NOTIFY, { identityCheck: false }))
  await assert.rejects(db.exec(migrationFileSql('preview', SUBSCRIPTION, { identityCheck: false })), /Föregående migrering billing-review-audit-schema\.sql/)
  await db.exec(migrationFileSql('preview', AUDIT, { identityCheck: false }))
  await assert.rejects(db.exec(migrationFileSql('preview', SUBSCRIPTION)), /Inte Neon Preview/)
  await assert.rejects(db.exec(migrationFileSql('production', SUBSCRIPTION)), /Inte Neon Production/)
  // Befintliga rader och auditposter, även ett beslutat och verifierat ärende
  const A1 = '00000000-0000-4000-8000-000000000011', A2 = '00000000-0000-4000-8000-000000000012'
  await db.exec(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, decision, decided_at, decided_by, decision_audit_id, stripe_verified_at, stripe_verified_by, stripe_verified_audit_id)
    VALUES ('evt_beslutad', 'billing_country', 'u1', 'rejected', now(), 'admin', '${A1}', now(), 'admin', '${A2}')`)
  await db.exec(`INSERT INTO billing_review_audit (audit_id, review_id, admin_user_id, action, environment, result, finished_at) VALUES ('${A1}', 1, 'admin', 'reject', 'preview', 'ok', now())`)
  const snapshot = async () => [
    (await db.query('SELECT * FROM billing_reviews ORDER BY id')).rows,
    (await db.query('SELECT * FROM billing_review_audit ORDER BY id')).rows,
  ]
  const before = await snapshot()
  await db.exec(migrationFileSql('preview', SUBSCRIPTION, { identityCheck: false }))
  await db.exec(migrationFileSql('preview', SUBSCRIPTION, { identityCheck: false }))
  assert.equal((await registeredNames(db)).length, LAUNCH_BATCH_END + 3)
  const after = await snapshot()
  assert.deepEqual(after[1], before[1], 'auditloggen oförändrad')
  assert.deepEqual((after[0] as Record<string, unknown>[]).map(({ stripe_subscription_id, ...r }) => (assert.equal(stripe_subscription_id, null), r)), before[0],
    'befintliga rader oförändrade och utan abonnemang (restriktivt, hela kontot)')

  // retry_notify tillåts, okända åtgärder nekas fortfarande
  await db.exec(`INSERT INTO billing_review_audit (audit_id, review_id, admin_user_id, action, environment) VALUES ('00000000-0000-4000-8000-000000000013', 1, 'admin', 'retry_notify', 'preview')`)
  await assert.rejects(db.exec(`INSERT INTO billing_review_audit (audit_id, review_id, admin_user_id, action, environment) VALUES ('00000000-0000-4000-8000-000000000014', 1, 'admin', 'refund', 'preview')`), /billing_review_audit_action_check/)
  // Abonnemanget sätts en gång och kan sedan inte ändras eller tas bort; beslutsskyddet gäller fortfarande
  await db.exec(`INSERT INTO billing_reviews (stripe_event_id, type, user_id, stripe_subscription_id) VALUES ('evt_sub', 'billing_country', 'u1', 'sub_1')`)
  await assert.rejects(db.exec(`UPDATE billing_reviews SET stripe_subscription_id = 'sub_2' WHERE stripe_event_id = 'evt_sub'`), /Abonnemanget i billing_reviews kan inte ändras/)
  await assert.rejects(db.exec(`UPDATE billing_reviews SET stripe_subscription_id = NULL WHERE stripe_event_id = 'evt_sub'`), /kan inte ändras/)
  await assert.rejects(db.exec(`UPDATE billing_reviews SET decision = 'approved' WHERE stripe_event_id = 'evt_beslutad'`), /Beslutet i billing_reviews kan inte ändras/)
  // Kontoradering fungerar fortfarande
  await db.exec(`DELETE FROM users WHERE id = 'u1'`)
  assert.equal((await db.query(`SELECT 1 FROM billing_reviews WHERE user_id IS NULL`)).rows.length, 3)
})

test('migrering 29 (SCB-lagring): block per miljö är aktuella och identitetslåsta, kräver 28, rör inga befintliga rader och kan köras igen', async () => {
  const m = laterMigrationFiles().find(x => x.file === SCB_RETENTION)!
  assert.match(m.production, /^docs\/migrations\/29-scb-retention\.production\.sql$/)
  for (const target of ['preview', 'production'] as const) {
    const sql = readFileSync(path.join(PROJECT_ROOT, m[target]), 'utf8')
    assert.equal(sql, migrationFileSql(target, SCB_RETENTION), 'kör npm run db:production-sql')
    assert.match(sql, /Föregående migrering billing-review-subscription-schema\.sql är inte registrerad/)
    assert.ok(!/\b(DROP\s+(TABLE|COLUMN|INDEX|SCHEMA|TRIGGER|FUNCTION)|TRUNCATE|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i.test(sql), 'ingen destruktiv operation och ingen rensning i migreringen')
    assert.equal(sql.includes('br-broad-lake-b9847l48'), target === 'preview')
    assert.equal(sql.includes('br-bitter-cake-b91gx9ub'), target === 'production')
  }
  const db = await launchedCopy()
  for (const f of [NOTIFY, AUDIT]) await db.exec(migrationFileSql('preview', f, { identityCheck: false }))
  await assert.rejects(db.exec(migrationFileSql('preview', SCB_RETENTION, { identityCheck: false })), /Föregående migrering billing-review-subscription-schema\.sql/)
  await db.exec(migrationFileSql('preview', SUBSCRIPTION, { identityCheck: false }))
  await assert.rejects(db.exec(migrationFileSql('production', SCB_RETENTION)), /Inte Neon Production/)
  // Befintliga SCB-leads och mejlhistorik: oförändrade av migreringen (inget raderas, inga tider sätts)
  await db.exec(`INSERT INTO lead_contacts (user_id, name, email, place_id, source, created_at) VALUES ('u1', 'Bageri AB', 'info@bageri.example', 'scb:123', 'scb', now() - interval '40 days')`)
  await db.exec(`INSERT INTO email_generations (user_id, form_data, result, created_at) VALUES ('u1', '{"prospectName":"Bageri AB"}', '{}', now() - interval '40 days')`)
  const snapshot = async () => [(await db.query('SELECT * FROM lead_contacts ORDER BY id')).rows, (await db.query('SELECT * FROM email_generations ORDER BY id')).rows]
  const before = await snapshot()
  await db.exec(migrationFileSql('preview', SCB_RETENTION, { identityCheck: false }))
  await db.exec(migrationFileSql('preview', SCB_RETENTION, { identityCheck: false }))
  const after = await snapshot()
  assert.deepEqual((after[0] as Record<string, unknown>[]).map(({ scb_stored_at, scb_purged_at, ...r }) => (assert.equal(scb_stored_at, null), assert.equal(scb_purged_at, null), r)), before[0])
  assert.deepEqual((after[1] as Record<string, unknown>[]).map(({ scb_data, ...r }) => (assert.equal(scb_data, null), r)), before[1])
  // Första lagringstiden och rensningstiden sätts en gång och kan sedan inte ändras
  await db.exec(`UPDATE lead_contacts SET scb_stored_at = now() - interval '5 days' WHERE place_id = 'scb:123'`)
  await assert.rejects(db.exec(`UPDATE lead_contacts SET scb_stored_at = now() WHERE place_id = 'scb:123'`), /scb_stored_at i lead_contacts kan inte ändras/)
  await assert.rejects(db.exec(`UPDATE lead_contacts SET scb_stored_at = NULL WHERE place_id = 'scb:123'`), /kan inte ändras/)
  await db.exec(`UPDATE lead_contacts SET scb_purged_at = now() WHERE place_id = 'scb:123'`)
  await assert.rejects(db.exec(`UPDATE lead_contacts SET scb_purged_at = NULL WHERE place_id = 'scb:123'`), /scb_purged_at i lead_contacts kan inte ändras/)
  // Övriga uppdateringar och kontoradering fungerar
  await db.exec(`UPDATE lead_contacts SET notes = 'Ring i januari', status = 'kontaktad' WHERE place_id = 'scb:123'`)
  await db.exec(`DELETE FROM users WHERE id = 'u1'`)
})
