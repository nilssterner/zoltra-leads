import './alias'
import { writeFileSync } from 'fs'
import { productionMigrationSql } from '../lib/maintenance/productionMigrations'

// Skriver docs/production-migrations.sql (npm run db:production-sql). Ingen databasanslutning.
writeFileSync('docs/production-migrations.sql', productionMigrationSql())
console.log('docs/production-migrations.sql uppdaterad')
