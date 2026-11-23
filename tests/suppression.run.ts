import './alias'
import { Pool } from 'pg'
import readline from 'readline'
import {
  addSuppression, initSuppressions, reconcileSuppressions, verifySuppressions, withdrawSuppression,
  adoptSuppressions, REQUEST_REF, VERIFICATION_METHODS, type VerificationMethod,
} from '../lib/maintenance/suppression'
import { databaseEndpoint, databaseIdentity, IDENTITY_SQL, suppressionKeyConfigured, suppressionKeyId, type IdentityRow } from '../lib/leads/suppression'
import { anchorStore, blobAnchorStore } from '../lib/leads/suppressionAnchor'

// Administration av spärrlistan (rutinen: docs/gdpr-invandningar.md).
//   Lokalt (standard): den lokala databasen, ankaret i en lokal fil (ZOLTRA_SUPPRESSION_ANCHOR_FILE).
//   --target preview --blob-store <store-id>: Neon stripe-preview och det privata Blob-lagret för Preview (OIDC).
//     Anslutningssträngen, spärrnyckeln och OIDC-token skrivs in dolt vid frågor – aldrig som argument eller i miljön.
//     Bara databasidentiteten PREVIEW_IDENTITY (Neon-projekt, gren, databas – rapporterad av servern) godtas.
//     Production-endpointen avvisas redan före anslutningen. Production stöds inte.
//   npm run db:suppress -- add --kind email --ref INV-2026-001 --verified-by email_reply [--execute]
//   npm run db:suppress -- withdraw --kind email --ref INV-2026-002 [--execute]
//   npm run db:suppress -- verify | init [--adopt-existing] | reconcile [--execute] [--apply-withdrawals] | adopt --ref INV-…
// Utan --execute: torrkörning, inget ändras. Värdet skrivs in vid frågan och tas aldrig emot som argument (hamnar inte
// i skalets historik). Varken värdet, hashen eller nyckeln skrivs ut – bara ärendereferenser, antal och orsakskoder.
// Databasadressen läses aldrig från miljön (DATABASE_URL), så skriptet kan inte av misstag nå Production.

const DEV_URL = 'postgres://zoltra:zoltra_local@127.0.0.1:54329/zoltra_dev?sslmode=disable'
const PREVIEW_IDENTITY = 'neon:noisy-bar-83666831/br-broad-lake-b9847l48/neondb'
const PRODUCTION_ENDPOINT = 'ep-proud-feather-b9f7me80'
const COMMANDS = ['add', 'withdraw', 'verify', 'init', 'reconcile', 'adopt'] as const

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

/** Fråga utan eko i terminalen (hemligheter). Svaret skrivs aldrig ut. */
function askHidden(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  process.stdout.write(question)
  ;(rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = () => {}
  return new Promise(resolve => rl.question('', answer => {
    rl.close()
    process.stdout.write('\n')
    resolve(answer.trim())
  }))
}

function askValue(kind: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  return new Promise(resolve => rl.question(kind === 'email' ? 'E-postadress: ' : 'Telefonnummer: ', answer => {
    rl.close()
    resolve(answer)
  }))
}

async function main() {
  const command = process.argv[2] as typeof COMMANDS[number]
  if (!command || command === '--help' as never || process.argv.includes('--help')) {
    console.log(`Kommandon: ${COMMANDS.join(' | ')}. Lägg till --target preview --blob-store <id> för Preview, --execute för att spara.`)
    console.log('Se docs/gdpr-invandningar.md.')
    return
  }
  if (!COMMANDS.includes(command)) throw new Error(`Ange ett kommando: ${COMMANDS.join(' | ')}`)
  const targetName = arg('target') ?? 'local'
  if (targetName !== 'local' && targetName !== 'preview') throw new Error('Bara --target local eller --target preview stöds')
  const preview = targetName === 'preview'
  const execute = process.argv.includes('--execute')

  let url = DEV_URL
  let store = anchorStore()
  if (preview) {
    const storeId = arg('blob-store')
    if (!storeId) throw new Error('Ange --blob-store med Preview-lagrets id (zoltra-suppression-preview)')
    url = await askHidden('Anslutningssträng till Neon stripe-preview: ')
    if (databaseEndpoint(url) === PRODUCTION_ENDPOINT) throw new Error('Anslutningen gäller Production – avbryter')
    process.env.ZOLTRA_SUPPRESSION_KEY = await askHidden('Spärrnyckel för Preview: ')
    const oidcToken = await askHidden('OIDC-token för Vercel Preview: ')
    if (!oidcToken) throw new Error('OIDC-token saknas – avbryter')
    store = blobAnchorStore({ storeId, oidcToken })
  }
  if (!suppressionKeyConfigured()) throw new Error('Spärrnyckeln saknas eller är för kort (minst 32 tecken)')
  if (!store) throw new Error('ZOLTRA_SUPPRESSION_ANCHOR_FILE saknas – ange en lokal fil för ankaret')
  const target = { store, url }

  const kind = arg('kind')
  const requestRef = arg('ref') ?? ''
  if ((command === 'add' || command === 'withdraw') && kind !== 'email' && kind !== 'phone') throw new Error('Ange --kind email eller --kind phone')
  if (['add', 'withdraw', 'adopt'].includes(command) && !REQUEST_REF.test(requestRef)) throw new Error('Ange --ref INV-ÅÅÅÅ-NNN (ärendereferens i ärenderegistret)')
  const verifiedBy = arg('verified-by') as VerificationMethod
  if (command === 'add' && !VERIFICATION_METHODS.includes(verifiedBy)) throw new Error(`Ange --verified-by ${VERIFICATION_METHODS.join(' | ')}`)
  const value = command === 'add' || command === 'withdraw' ? await askValue(kind!) : ''

  const pool = new Pool({ connectionString: url, max: 1 })
  const client = await pool.connect()
  try {
    const { rows } = await client.query<IdentityRow & { port: number }>(`SELECT ${IDENTITY_SQL}, inet_server_port() AS port`)
    const id = databaseIdentity(rows[0], url)
    const expected = preview ? 'identity' in id && id.identity === PREVIEW_IDENTITY : rows[0].db_name === 'zoltra_dev' && rows[0].port === 54329
    if (!expected) throw new Error(`Fel databas${'reason' in id ? ` (${id.reason})` : ''} – avbryter`)
    console.log(`Miljö: ${preview ? `Preview (${PREVIEW_IDENTITY})` : 'lokal'}`)
    console.log(`Nyckelns fingeravtryck: ${suppressionKeyId().slice(0, 8)}…`)
    if (command === 'add') {
      const report = await addSuppression(client, { kind: kind as 'email' | 'phone', value, requestRef, verifiedBy }, { execute, ...target })
      console.log(`Ärende ${requestRef} (${kind}, verifierad: ${verifiedBy})`)
      console.log(execute
        ? (report.added ? 'Spärren är registrerad.' : 'Uppgiften var redan spärrad – spärrlistan ändrades inte.')
        : (report.added ? 'Torrkörning – spärren skulle registreras.' : 'Torrkörning – uppgiften är redan spärrad.'))
      console.log(`Sökhistorik: ${report.searchHistoryRows} sökning(ar) ${execute ? 'rensade' : 'skulle rensas'}.`)
      console.log('Kundernas egna kopior (döljs vid läsning, ändras inte):', report.customerCopies)
    } else if (command === 'withdraw') {
      const { removed } = await withdrawSuppression(client, { kind: kind as 'email' | 'phone', value, requestRef }, { execute, ...target })
      console.log(removed ? `Spärren ${execute ? 'är återkallad' : 'skulle återkallas'} (ärende ${requestRef}).` : 'Uppgiften var inte spärrad.')
    } else if (command === 'verify') {
      console.log(await verifySuppressions(client, target))
    } else if (command === 'init') {
      const { entries } = await initSuppressions(client, { adoptExisting: process.argv.includes('--adopt-existing'), ...target })
      console.log(`Ankaret är skapat med ${entries} spärr(ar).`)
    } else if (command === 'reconcile') {
      console.log(await reconcileSuppressions(client, { execute, applyWithdrawals: process.argv.includes('--apply-withdrawals'), ...target }))
    } else {
      console.log(`Tog in ${(await adoptSuppressions(client, { requestRef, ...target })).adopted} spärr(ar) i ankaret.`)
    }
    if (!execute && ['add', 'withdraw', 'reconcile'].includes(command)) console.log('Inget ändrat. Kör med --execute för att spara.')
  } finally {
    client.release()
    await pool.end()
  }
}

main().catch(err => { console.error((err as Error).message); process.exit(1) })
