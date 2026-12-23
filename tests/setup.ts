// Testmiljö: inga riktiga nycklar, ingen databas och ingen nätverkstrafik.
// Importeras först i varje testfil, före koden som testas.
import Module from 'module'
import path from 'path'

Object.assign(process.env, {
  NODE_ENV: 'test',
  ANTHROPIC_API_KEY: 'test-dummy',
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
  GOOGLE_CLIENT_ID: 'test-google-client',
  MICROSOFT_CLIENT_ID: 'test-microsoft-client',
  NEXT_PUBLIC_BASE_URL: 'http://localhost:3000',
  BETTER_AUTH_URL: 'http://localhost:3000',
  BETTER_AUTH_SECRET: 'test-secret-som-bara-anvands-i-tester-0123456789',
  RESEND_API_KEY: 'test-dummy',
  AUTH_EMAIL_FROM: 'Zoltra <test@example.invalid>',
  // Testerna sätter x-real-ip per förfrågan (som en betrodd proxy)
  ZOLTRA_TRUST_PROXY: '1',
  // Leadkällan måste anges uttryckligen; Google Places-testerna använder den källan (SCB-testerna sätter scb)
  ZOLTRA_LEAD_SOURCE: 'google_places',
  // Spärrlistan för kontaktuppgifter (lib/leads/suppression.ts); bara för tester
  ZOLTRA_SUPPRESSION_KEY: 'test-spärrnyckel-som-bara-används-i-tester-0123456789',
})
for (const key of ['DATABASE_URL', 'DATABASE_CA_CERT', 'GOOGLE_PLACES_API_KEY', 'GOOGLE_CLIENT_SECRET', 'MICROSOFT_CLIENT_SECRET']) {
  delete process.env[key]
}

// Alla fetch-anrop fångas och besvaras lokalt. Mejl "skickade" via Resend sparas i sentEmails.
// Tester kan registrera en hanterare (mockFetch) för t.ex. mockade Google-svar.
type FetchHandler = (url: string, init?: RequestInit) => Response | undefined | Promise<Response | undefined>
let fetchHandler: FetchHandler | null = null
export function mockFetch(handler: FetchHandler | null) { fetchHandler = handler }

export const fetchCalls: string[] = []
export const sentEmails: { to: string; subject: string; text: string; key?: string | null }[] = []
/**
 * failNext: nästa mejl till Resend misslyckas (status 500).
 * idempotency: som Resend – en idempotensnyckel som redan tagits emot ger 409 och inget nytt mejl
 * (avstängt som standard; resendKeys är nycklarna som "Resend" har sett, även efter en "omstart" av appen).
 */
export const emailControl = { failNext: false, idempotency: false }
export const resendKeys = new Set<string>()
export function resetFetchCalls() { fetchCalls.length = 0 }
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input)
  if (url === 'https://api.resend.com/emails') {
    if (emailControl.failNext) { emailControl.failNext = false; return new Response('{}', { status: 500 }) }
    const key = new Headers(init?.headers).get('idempotency-key')
    if (emailControl.idempotency && key) {
      if (resendKeys.has(key)) return new Response(JSON.stringify({ name: 'invalid_idempotent_request' }), { status: 409 })
      resendKeys.add(key)
    }
    sentEmails.push({ ...JSON.parse(String(init?.body)), key })
    return new Response(JSON.stringify({ id: 'stub' }), { status: 200 })
  }
  fetchCalls.push(url)
  const mocked = await fetchHandler?.(url, init)
  return mocked ?? new Response(JSON.stringify({ error: 'stub' }), { status: 400 })
}) as typeof fetch

// Lös upp sökvägsaliaset "@/" mot den kompilerade testkatalogen
const root = path.resolve(__dirname, '..')
const loader = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string }
const resolve = loader._resolveFilename
loader._resolveFilename = function (this: unknown, request: string, ...rest: unknown[]) {
  // CSS-importer i komponenter (t.ex. app/global-error.tsx) laddas inte i Node-testerna: en tom modul
  if (request.endsWith('.css')) return CSS_STUB
  return resolve.call(this, request.startsWith('@/') ? path.join(root, request.slice(2)) : request, ...rest)
}
const CSS_STUB = path.join(__dirname, '__css-stub__.js')
;(Module as unknown as { _cache: Record<string, unknown> })._cache[CSS_STUB] = { id: CSS_STUB, filename: CSS_STUB, loaded: true, exports: {} }

// DNS-uppslag i testerna görs aldrig på riktigt: "intern" i värdnamnet pekar på ett privat nät, allt annat på en publik adress
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('../lib/safeFetch').setResolverForTests(async (host: string) => [/intern/.test(host) ? '10.0.0.5' : '93.184.216.34'])
