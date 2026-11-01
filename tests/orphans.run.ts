import { Pool } from 'pg'
import { countOrphans, deleteOrphans } from '../lib/maintenance/orphans'

// Äldre anonyma rader i den LOKALA utvecklingsdatabasen.
//   npm run db:orphans                 torrkörning: visar antal rader per tabell, ändrar ingenting
//   npm run db:orphans -- --execute    raderar dem i en transaktion och validerar främmande nycklar
// Adressen är fast och läses aldrig från miljön: produktion kan inte nås härifrån.

const DEV_URL = 'postgres://zoltra:zoltra_local@127.0.0.1:54329/zoltra_dev?sslmode=disable'

async function main() {
  const pool = new Pool({ connectionString: DEV_URL, max: 1 })
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ db: string; port: number }>('SELECT current_database() AS db, inet_server_port() AS port')
    if (rows[0].db !== 'zoltra_dev' || rows[0].port !== 54329) throw new Error('Fel databas – avbryter')
    console.log('Rader utan konto:', await countOrphans(client))
    if (process.argv.includes('--execute')) console.log('Raderade:', await deleteOrphans(client))
    else console.log('Torrkörning – inget ändrat. Kör med --execute för att radera.')
  } finally {
    client.release()
    await pool.end()
  }
}

main().catch(err => { console.error(err.message); process.exit(1) })
