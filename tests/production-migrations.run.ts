import './alias'
import { mkdirSync, writeFileSync } from 'fs'
import { laterMigrationFiles, migrationFileSql, productionMigrationSql } from '../lib/maintenance/productionMigrations'

// Skriver docs/production-migrations.sql (lanseringsomgången) och ett block per miljö för senare migreringar i
// docs/migrations/ (npm run db:production-sql). Ingen databasanslutning.
writeFileSync('docs/production-migrations.sql', productionMigrationSql())
mkdirSync('docs/migrations', { recursive: true })
for (const m of laterMigrationFiles()) {
  writeFileSync(m.preview, migrationFileSql('preview', m.file))
  writeFileSync(m.production, migrationFileSql('production', m.file))
}
console.log('docs/production-migrations.sql och docs/migrations/ uppdaterade')
