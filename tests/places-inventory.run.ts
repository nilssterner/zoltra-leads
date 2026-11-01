import { Pool } from 'pg'
import { countPlacesDerivedContent } from '../lib/maintenance/placesInventory'

// Inventering av sparat innehåll som kan komma från Google Places, i den LOKALA utvecklingsdatabasen.
//   npm run db:places-inventory     (skrivskyddad)
// Adressen är fast och läses aldrig från miljön: produktion kan inte nås härifrån.

const DEV_URL = 'postgres://zoltra:zoltra_local@127.0.0.1:54329/zoltra_dev?sslmode=disable'

async function main() {
  const pool = new Pool({ connectionString: DEV_URL, max: 1 })
  const client = await pool.connect()
  try {
    await client.query('SET TRANSACTION READ ONLY').catch(() => null)
    console.log(await countPlacesDerivedContent(client))
  } finally {
    client.release()
    await pool.end()
  }
}

main().catch(err => { console.error(err.message); process.exit(1) })
