// Lokal utvecklingsdatabas för Zoltra: PostgreSQL 16 via embedded-postgres, ingen extern tjänst.
//
//   npm run db:start             starta och kör saknade migreringar
//   npm run db:start -- --dry-run  visa väntande migreringar och radantal, ändra ingenting
//   npm run db:start -- --migrate  kör väntande migreringar mot en redan körande lokal databas
//
// Första gången skapas ett kluster i .local-db/ (gitignorerat). Databasen zoltra_dev skapas,
// migreringarna i lib/db/migrations.json körs i ordning och servern körs tills du trycker Ctrl+C.
// Skriptet läser aldrig DATABASE_URL och kan bara ansluta till 127.0.0.1:54329.

import EmbeddedPostgres from 'embedded-postgres'
import { existsSync, readFileSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOST = '127.0.0.1'
const PORT = 54329
const USER = 'zoltra'
const PASSWORD = 'zoltra_local' // endast lokalt, servern lyssnar bara på localhost
const DATABASE = 'zoltra_dev'
const DATA_DIR = path.join(ROOT, '.local-db', 'data')
const DRY_RUN = process.argv.includes('--dry-run')
const MIGRATE_ONLY = process.argv.includes('--migrate')

const server = new EmbeddedPostgres({
  databaseDir: DATA_DIR,
  port: PORT,
  user: USER,
  password: PASSWORD,
  persistent: true,
  onLog: () => {},
  onError: message => console.error(String(message)),
})

async function migrate(client) {
  // Skydd: migreringar körs endast mot den lokala utvecklingsdatabasen
  if (client.host !== HOST || client.port !== PORT || client.database !== DATABASE) {
    throw new Error('Vägrar köra migreringar mot annat än den lokala utvecklingsdatabasen')
  }
  const files = JSON.parse(readFileSync(path.join(ROOT, 'lib/db/migrations.json'), 'utf8'))
  if (DRY_RUN) {
    const { rows } = await client.query(`SELECT to_regclass('schema_migrations') IS NOT NULL AS exists`)
    const applied = rows[0].exists ? (await client.query('SELECT name FROM schema_migrations')).rows.map(r => r.name) : []
    const pending = files.filter(f => !applied.includes(f))
    console.log(`  Körda: ${applied.join(', ') || '–'}\n  Väntande: ${pending.join(', ') || '–'}`)
    return
  }
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`)
  for (const file of files) {
    const { rowCount } = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file])
    if (rowCount) continue
    await client.query('BEGIN')
    try {
      await client.query(readFileSync(path.join(ROOT, 'lib/db', file), 'utf8'))
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
      await client.query('COMMIT')
      console.log(`  ✓ ${file}`)
    } catch (err) {
      await client.query('ROLLBACK')
      throw new Error(`Migreringen ${file} misslyckades: ${err.message}`)
    }
  }
}

if (MIGRATE_ONLY) {
  const { default: pg } = await import('pg')
  const running = new pg.Client({ host: HOST, port: PORT, user: USER, password: PASSWORD, database: DATABASE })
  await running.connect()
  console.log('Kör väntande migreringar mot den körande lokala databasen …')
  await migrate(running)
  await running.end()
  console.log('Klart.')
  process.exit(0)
}

if (!existsSync(path.join(DATA_DIR, 'PG_VERSION'))) {
  console.log('Skapar lokalt databaskluster i .local-db/ …')
  await server.initialise()
}
await server.start()

const admin = server.getPgClient('postgres', HOST)
await admin.connect()
const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [DATABASE])
await admin.end()
if (!rowCount) await server.createDatabase(DATABASE)

const client = server.getPgClient(DATABASE, HOST)
await client.connect()
console.log(DRY_RUN ? 'Torrkörning – inga ändringar görs:' : 'Kör migreringar …')
await migrate(client)

// Radantal per tabell, för att kunna jämföra före och efter en migrering
const { rows: tables } = await client.query(
  `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`
)
const counts = []
for (const { table_name } of tables) {
  const { rows } = await client.query(`SELECT COUNT(*)::int AS n FROM "${table_name}"`)
  counts.push(`${table_name}=${rows[0].n}`)
}
console.log(`  Rader: ${counts.join(', ')}`)
await client.end()

if (DRY_RUN) {
  await server.stop()
  process.exit(0)
}

console.log(`\nLokal databas redo: postgres://${USER}:${PASSWORD}@${HOST}:${PORT}/${DATABASE}?sslmode=disable`)
console.log('Tryck Ctrl+C för att stoppa.')

const shutdown = async () => {
  await server.stop()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
setInterval(() => {}, 1 << 30)
