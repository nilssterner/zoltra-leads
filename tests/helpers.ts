import { sentEmails } from './setup'
import path from 'path'
import http from 'http'
import { AddressInfo } from 'net'
import { readFileSync, mkdtempSync, rmSync } from 'fs'
import os from 'os'
import net from 'net'
import { NextRequest } from 'next/server'
import { Pool } from 'pg'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import type EmbeddedPostgresType from 'embedded-postgres'
import MIGRATIONS from '../lib/db/migrations.json'

import type * as DbModule from '@/lib/db'
import type * as SuppressionAdmin from '@/lib/maintenance/suppression'
import { memoryAnchorStore, setAnchorStoreForTests } from '@/lib/leads/suppressionAnchor'

export const BASE = 'http://localhost:3000'

/** Laddar en appmodul först när den behövs (efter att testdatabasen startats). */
export function load<T>(id: string): T {
  return require(id) as T
}
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..')

export function migrationSql(): string[] {
  return MIGRATIONS.map(file => readFileSync(path.join(PROJECT_ROOT, 'lib/db', file), 'utf8'))
}

/** Gemensamt gränssnitt för direkta SQL-frågor i testerna (PGlite eller riktig PostgreSQL). */
export interface TestDb {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>
  exec(sql: string): Promise<unknown>
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as AddressInfo
      srv.close(() => resolve(port))
    })
    srv.on('error', reject)
  })
}

/**
 * Startar en lokal testdatabas med projektets migreringar i rätt ordning.
 * TEST_DB=postgres: riktig PostgreSQL 16 (embedded-postgres) i ett temporärt kluster som raderas efteråt.
 * Annars: PGlite i minnet. Måste köras innan appens moduler laddas (poolen skapas vid import).
 */
export async function startTestDatabase(): Promise<{ db: TestDb; stop: () => Promise<void> }> {
  const started = process.env.TEST_DB === 'postgres' ? await startEmbeddedPostgres() : await startPglite()
  await initSuppressionAnchor()
  return started
}

/**
 * Simulerat ankare för spärrlistan (lib/leads/suppressionAnchor.ts) – ingen riktig Blob. Initieras med
 * administrationskoden mot testdatabasen, som i drift. Spärrlistan och suppression_state måste vara tomma.
 */
export async function initSuppressionAnchor() {
  const store = memoryAnchorStore()
  setAnchorStoreForTests(store)
  const { pool } = load<typeof DbModule>('@/lib/db')
  const client = await pool!.connect()
  try {
    await load<typeof SuppressionAdmin>('@/lib/maintenance/suppression').initSuppressions(client)
  } finally {
    client.release()
  }
  return store
}

async function closeAppPool() {
  const { pool } = load<typeof DbModule>('@/lib/db')
  await pool?.end()
}

async function startPglite() {
  const db = await PGlite.create({ extensions: { pgcrypto } })
  for (const sql of migrationSql()) await db.exec(sql)
  const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections: 20 })
  await server.start()
  process.env.DATABASE_URL = `postgres://postgres:postgres@${server.getServerConn()}/postgres?sslmode=disable`
  return {
    db: db as TestDb,
    async stop() {
      await closeAppPool()
      await server.stop()
      await db.close()
    },
  }
}

async function startEmbeddedPostgres() {
  const { default: EmbeddedPostgres } = load<{ default: typeof EmbeddedPostgresType }>('embedded-postgres')
  const dir = mkdtempSync(path.join(os.tmpdir(), 'zoltra-test-pg-'))
  const port = await freePort()
  const credentials = { user: 'zoltra_test', password: 'zoltra_test' }
  const server = new EmbeddedPostgres({
    databaseDir: dir, port, ...credentials, persistent: false, onLog: () => {}, onError: () => {},
  })
  await server.initialise()
  await server.start()
  await server.createDatabase('zoltra_test')

  const pool = new Pool({ host: '127.0.0.1', port, database: 'zoltra_test', ...credentials, max: 4 })
  for (const sql of migrationSql()) await pool.query(sql)
  process.env.DATABASE_URL = `postgres://${credentials.user}:${credentials.password}@127.0.0.1:${port}/zoltra_test?sslmode=disable`

  return {
    db: {
      query: (sql: string, params?: unknown[]) => pool.query(sql, params),
      exec: (sql: string) => pool.query(sql),
    } as TestDb,
    async stop() {
      await closeAppPool()
      await pool.end()
      await server.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

// Varje anrop får en egen IP om inget annat anges, så att rate limiting inte påverkar andra tester
let ipCounter = 0
function uniqueIp(): string {
  ipCounter++
  return `10.200.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`
}

export function request(pathname: string, init: { method?: string; body?: unknown; cookie?: string; ip?: string } = {}): NextRequest {
  const ip = init.ip ?? uniqueIp()
  const headers: Record<string, string> = { origin: BASE, 'x-real-ip': ip, 'x-forwarded-for': ip }
  if (init.cookie) headers.cookie = init.cookie
  if (init.body !== undefined) headers['content-type'] = 'application/json'
  return new NextRequest(`${BASE}${pathname}`, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
}

/** Cookie-header ("namn=värde; …") från Set-Cookie i ett svar, utan raderade cookies. */
export function cookiesFrom(res: Response): string {
  return res.headers.getSetCookie()
    .map(c => c.split(';')[0])
    .filter(c => !c.endsWith('='))
    .join('; ')
}

export async function waitForEmail(to: string): Promise<{ to: string; subject: string; text: string }> {
  for (let i = 0; i < 50; i++) {
    const mail = sentEmails.find(m => m.to === to)
    if (mail) return mail
    await new Promise(r => setTimeout(r, 20))
  }
  throw new Error(`Inget mejl skickades till ${to}`)
}

export function verificationLink(text: string): string {
  const match = text.match(/https?:\/\/\S+\/api\/auth\/verify-email\S+/)
  if (!match) throw new Error('Ingen verifieringslänk i mejlet')
  return match[0]
}

/**
 * Lokal ersättning för Claude (Anthropic Messages API) på 127.0.0.1.
 * Måste startas innan appens moduler laddas, eftersom klienten läser ANTHROPIC_BASE_URL vid import.
 */
export async function startMockClaude() {
  const prompts: string[] = []
  let responder: (prompt: string) => { status: number; text?: string } = () => ({ status: 400 })

  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', chunk => { raw += chunk })
    req.on('end', () => {
      const body = JSON.parse(raw)
      const prompt = String(body.messages?.[0]?.content ?? '')
      prompts.push(prompt)
      const { status, text } = responder(prompt)
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(status === 200
        ? {
            id: 'msg_test', type: 'message', role: 'assistant', model: body.model,
            content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          }
        : { type: 'error', error: { type: 'invalid_request_error', message: 'mockat fel' } }))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    prompts,
    respond(fn: typeof responder) { responder = fn },
    async stop() {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    },
  }
}

type Handler = (req: NextRequest) => Promise<Response>

/** Registrerar, verifierar via mejllänken och returnerar sessionens cookie-header. */
export async function createVerifiedUser(authRoute: { GET: Handler; POST: Handler }, email: string, password = 'säkert-lösenord-123') {
  const signUp = await authRoute.POST(request('/api/auth/sign-up/email', { body: { email, password, name: '' } }))
  if (!signUp.ok) throw new Error(`Registrering misslyckades: ${signUp.status} ${await signUp.text()}`)
  const link = new URL(verificationLink((await waitForEmail(email)).text))
  const verified = await authRoute.GET(request(link.pathname + link.search))
  const cookie = cookiesFrom(verified)
  if (!cookie.includes('zoltra.session_token')) throw new Error('Ingen session efter verifiering')
  return cookie
}
