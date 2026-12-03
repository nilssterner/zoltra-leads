import { readFileSync } from 'fs'
import path from 'path'
import MIGRATIONS from '@/lib/db/migrations.json'
import { SUPPRESSION_TARGETS } from '@/lib/leads/suppressionTargets'

// Migreringsblock för Neon Production (docs/production-lansering.md). Genereras ur lib/db/*.sql så att de inte kan
// glida isär från migreringsfilerna (npm run db:production-sql skriver docs/production-migrations.sql; testerna
// kontrollerar att filen är aktuell och kör blocken mot en kopia av Production-schemat).
// Varje block är en DO-sats (en transaktion): identiteten kontrolleras mot serverns egna Neon-inställningar (inte
// klientens SET), föregående migrering måste vara registrerad, redan registrerade hoppas över, och filen körs
// oförändrad innan den registreras. Ett fel rullar tillbaka hela blocket.

/** Registrerade migreringar i Production (inventering 2026-11-29): de 16 första i migrations.json */
export const PRODUCTION_REGISTERED = 16

/** Sista migreringen i lanseringsomgången (docs/production-migrations.sql, nr 17–25, körd i Production). Senare
 *  migreringar körs en i taget med egna block per miljö (docs/migrations/, migrationFileSql). */
export const LAUNCH_BATCH_END = 25

type Target = 'preview' | 'production'
const TARGET_LABEL: Record<Target, string> = { preview: 'Neon Preview', production: 'Neon Production' }

/** Mönster som aldrig får finnas i ett Production-block (inga destruktiva operationer) */
const DESTRUCTIVE = /\b(DROP\s+(TABLE|COLUMN|INDEX|SCHEMA)|TRUNCATE|DELETE\s+FROM|UPDATE\s+\w+\s+SET)\b/i

/** lead_searches finns redan i Production utan registrering: kolumner, typer, NOT NULL och nycklar måste stämma */
const LEAD_SEARCHES_COLUMNS: [string, string][] = [
  ['id', 'uuid'], ['user_id', 'text'], ['source', 'text'], ['params', 'jsonb'], ['message', 'text'],
  ['results', 'jsonb'], ['contacts', 'jsonb'], ['created_at', 'timestamp with time zone'],
]

/**
 * Tabeller och kolumner som filen skapar med IF NOT EXISTS. I Production får de inte redan finnas (utom lead_searches,
 * som kontrolleras i detalj): IF NOT EXISTS skulle annars tyst hoppa över ett objekt med en annan form.
 */
function createdObjects(sql: string): string[] {
  const tables = Array.from(sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)).map(m => m[1]).filter(t => t !== 'lead_searches')
  const columns = Array.from(sql.matchAll(/ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS (\w+)/g))
  return [
    ...tables.map(t => `  IF to_regclass('public.${t}') IS NOT NULL THEN RAISE EXCEPTION '${t} finns redan utan registrering – kontrollera manuellt, inget har ändrats'; END IF;`),
    ...columns.map(([, t, c]) => `  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${t}' AND column_name = '${c}') THEN
    RAISE EXCEPTION '${t}.${c} finns redan utan registrering – kontrollera manuellt, inget har ändrats';
  END IF;`),
  ]
}

/** Identitetskontrollen för miljön: serverns egna Neon-inställningar, inte klientens SET */
function identitySql(target: Target): string {
  const [project, branch, db] = SUPPRESSION_TARGETS[target].identity.replace(/^neon:/, '').split('/')
  return `
  IF (SELECT count(*) FROM pg_settings WHERE name IN ('neon.project_id', 'neon.branch_id')
        AND source IN ('default', 'environment variable', 'configuration file', 'command line', 'global', 'override')) <> 2
     OR current_setting('neon.project_id', true) IS DISTINCT FROM '${project}'
     OR current_setting('neon.branch_id', true) IS DISTINCT FROM '${branch}'
     OR current_database() <> '${db}' THEN
    RAISE EXCEPTION 'Inte ${TARGET_LABEL[target]} (${project}/${branch}/${db}) – inget har ändrats';
  END IF;`
}

export function productionMigrationSql({ identityCheck = true }: { identityCheck?: boolean } = {}): string {
  const [project, branch, db] = SUPPRESSION_TARGETS.production.identity.replace(/^neon:/, '').split('/')
  const files = MIGRATIONS as string[]
  const pending = files.slice(PRODUCTION_REGISTERED, LAUNCH_BATCH_END)
  const identity = identityCheck ? identitySql('production') : ''
  const blocks = pending.map((file, i) => migrationBlock(file, PRODUCTION_REGISTERED + i, identity))
  return `-- Zoltra – migreringar för Neon Production (${project}/${branch}/${db}).
-- GENERERAD av npm run db:production-sql (lib/maintenance/productionMigrations.ts) – redigera inte för hand.
-- Kör ett block i taget i Neon SQL Editor med Production-grenen vald, i ordning. Varje block är en egen transaktion
-- och avbryts utan ändringar vid fel identitet, saknad föregående migrering eller fel. Redan registrerade hoppas över.
-- Inga destruktiva operationer. Gör en backupgren i Neon först. Se docs/production-lansering.md.

${blocks.join('\n\n')}
`
}

/** Ett block för migreringen med index i migrations.json: en DO-sats (transaktion) som kontrollerar identiteten,
 *  att föregående migrering är registrerad och att blocket inte redan körts, och sedan kör och registrerar filen. */
function migrationBlock(file: string, index: number, identity: string): string {
  const files = MIGRATIONS as string[]
  const sql = readFileSync(path.join(process.cwd(), 'lib/db', file), 'utf8')
  // Ersättningen av verified_by-villkoret (DROP CONSTRAINT IF EXISTS + ADD) i suppression-test-drill är tillåten
  if (DESTRUCTIVE.test(sql)) throw new Error(`${file} innehåller en destruktiv operation – inget block genereras`)
  if (sql.includes('$mig$')) throw new Error(`${file} innehåller $mig$`)
  const previous = files[index - 1]
  const special = file === 'lead-search-history-schema.sql' ? `
  -- Specialfall: tabellen finns redan utan registrering – exakt de förväntade kolumnerna, typerna och NOT NULL,
  -- primärnyckeln och den främmande nyckeln till users med ON DELETE CASCADE
  IF to_regclass('public.lead_searches') IS NOT NULL AND (
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_searches') <> ${LEAD_SEARCHES_COLUMNS.length}
    OR (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lead_searches' AND is_nullable = 'NO'
          AND (column_name, data_type) IN (${LEAD_SEARCHES_COLUMNS.map(([c, t]) => `('${c}', '${t}')`).join(', ')})) <> ${LEAD_SEARCHES_COLUMNS.length}
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lead_searches'::regclass AND contype = 'p'
          AND pg_get_constraintdef(oid) = 'PRIMARY KEY (id)')
    OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.lead_searches'::regclass AND contype = 'f'
          AND pg_get_constraintdef(oid) = 'FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE')) THEN
    RAISE EXCEPTION 'lead_searches finns men stämmer inte med migreringen (kolumner, typer eller nycklar) – inget har ändrats';
  END IF;` : ''
  const exists = createdObjects(sql)
  return `-- ${index + 1}. ${file}
DO $blk$
BEGIN${identity}
  IF to_regclass('public.schema_migrations') IS NULL THEN RAISE EXCEPTION 'schema_migrations saknas – inget har ändrats'; END IF;
  IF EXISTS (SELECT 1 FROM schema_migrations WHERE name = '${file}') THEN
    RAISE NOTICE '${file} är redan registrerad – hoppas över';
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = '${previous}') THEN
    RAISE EXCEPTION 'Föregående migrering ${previous} är inte registrerad – inget har ändrats';
  END IF;${special}${exists.length ? `\n${exists.join('\n')}` : ''}
  EXECUTE $mig$
${sql.trim()}
$mig$;
  INSERT INTO schema_migrations (name) VALUES ('${file}');
  RAISE NOTICE '${file} körd och registrerad';
END $blk$;`
}

/**
 * Fristående block för en migrering efter lanseringsomgången, för en viss miljö (Preview eller Production). Körs i
 * Neon SQL Editor med rätt gren vald; fel identitet, saknad föregående migrering eller redan befintliga kolumner
 * stoppar utan ändringar.
 */
export function migrationFileSql(target: Target, file: string, { identityCheck = true }: { identityCheck?: boolean } = {}): string {
  const files = MIGRATIONS as string[]
  const index = files.indexOf(file)
  if (index < LAUNCH_BATCH_END) throw new Error(`${file} ingår inte efter lanseringsomgången`)
  const [project, branch, db] = SUPPRESSION_TARGETS[target].identity.replace(/^neon:/, '').split('/')
  return `-- Zoltra – migrering ${index + 1} (${file}) för ${TARGET_LABEL[target]} (${project}/${branch}/${db}).
-- GENERERAD av npm run db:production-sql (lib/maintenance/productionMigrations.ts) – redigera inte för hand.
-- Kör i Neon SQL Editor med ${target === 'preview' ? 'Preview-grenen' : 'Production-grenen'} vald. Blocket är en egen transaktion och avbryts
-- utan ändringar vid fel identitet, saknad föregående migrering eller fel. Redan registrerad hoppas över.
-- Inga destruktiva operationer.${target === 'production' ? ' Gör en backupgren i Neon först.' : ''}

${migrationBlock(file, index, identityCheck ? identitySql(target) : '')}
`
}

/** Migreringar efter lanseringsomgången och deras filnamn i docs/migrations/ */
export function laterMigrationFiles(): { file: string; preview: string; production: string }[] {
  const files = MIGRATIONS as string[]
  return files.slice(LAUNCH_BATCH_END).map((file, i) => {
    const base = `docs/migrations/${LAUNCH_BATCH_END + i + 1}-${file.replace(/-schema\.sql$/, '')}`
    return { file, preview: `${base}.preview.sql`, production: `${base}.production.sql` }
  })
}
