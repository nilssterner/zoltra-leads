import { Pool } from 'pg'
import readline from 'readline'
import { addSuppression, REQUEST_REF, VERIFICATION_METHODS, type VerificationMethod } from '../lib/maintenance/suppression'
import { suppressionKeyConfigured } from '../lib/leads/suppression'

// Registrerar en spärr efter en VERIFIERAD invändning (rutinen: docs/gdpr-invandningar.md) i den LOKALA databasen.
//   ZOLTRA_SUPPRESSION_KEY=… npm run db:suppress -- --kind email --ref INV-2026-001 --verified-by email_reply
//   … --execute    sparar spärren och rensar sökhistoriken (utan flaggan: torrkörning, inget ändras)
// Värdet skrivs in vid frågan och tas aldrig emot som argument (hamnar inte i skalets historik). Varken värdet eller
// hashen skrivs ut – bara ärendereferensen och antal rader.
// Adressen är fast och läses aldrig från miljön: Preview och Production kan inte nås härifrån. Körning mot dem kräver
// ett separat beslut (se dokumentationen).

const DEV_URL = 'postgres://zoltra:zoltra_local@127.0.0.1:54329/zoltra_dev?sslmode=disable'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function askValue(kind: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  return new Promise(resolve => rl.question(kind === 'email' ? 'E-postadress som ska spärras: ' : 'Telefonnummer som ska spärras: ', answer => {
    rl.close()
    resolve(answer)
  }))
}

async function main() {
  const kind = arg('kind')
  const requestRef = arg('ref') ?? ''
  const verifiedBy = arg('verified-by') as VerificationMethod
  const execute = process.argv.includes('--execute')
  if (kind !== 'email' && kind !== 'phone') throw new Error('Ange --kind email eller --kind phone')
  if (!REQUEST_REF.test(requestRef)) throw new Error('Ange --ref INV-ÅÅÅÅ-NNN (ärendereferens i ärenderegistret)')
  if (!VERIFICATION_METHODS.includes(verifiedBy)) throw new Error(`Ange --verified-by ${VERIFICATION_METHODS.join(' | ')}`)
  if (!suppressionKeyConfigured()) throw new Error('ZOLTRA_SUPPRESSION_KEY saknas eller är för kort (minst 32 tecken)')

  const value = await askValue(kind)
  const pool = new Pool({ connectionString: DEV_URL, max: 1 })
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ db: string; port: number }>('SELECT current_database() AS db, inet_server_port() AS port')
    if (rows[0].db !== 'zoltra_dev' || rows[0].port !== 54329) throw new Error('Fel databas – avbryter')
    const report = await addSuppression(client, { kind, value, requestRef, verifiedBy }, { execute })
    console.log(`Ärende ${requestRef} (${kind}, verifierad: ${verifiedBy})`)
    console.log(execute
      ? (report.added ? 'Spärren är registrerad.' : 'Uppgiften var redan spärrad – spärrlistan ändrades inte.')
      : (report.added ? 'Torrkörning – spärren skulle registreras.' : 'Torrkörning – uppgiften är redan spärrad.'))
    console.log(`Sökhistorik: ${report.searchHistoryRows} sökning(ar) ${execute ? 'rensade' : 'skulle rensas'}.`)
    console.log('Kundernas egna kopior (döljs vid läsning, ändras inte):', report.customerCopies)
    if (!execute) console.log('Inget ändrat. Kör med --execute för att spara spärren.')
  } finally {
    client.release()
    await pool.end()
  }
}

main().catch(err => { console.error((err as Error).message); process.exit(1) })
