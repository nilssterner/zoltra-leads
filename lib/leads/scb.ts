import { isMockMode } from '@/lib/mockMode'
import { mockScbResponse } from '@/lib/mock/scb'
import { callCounter } from '@/lib/apiCosts'
import { queryOne } from '@/lib/db'
import { isBlocked, SCB_UNBLOCKED_CODE } from '@/lib/leads/scbCodes'
import { recordWorkplaceCheck } from '@/lib/leads/scbChecks'
import { AsyncLocalStorage } from 'async_hooks'
// Kommunernas ungefärliga mittpunkt [lat, lon] per kommunkod. Källa: Wikidata (CC0), P525 och P625, hämtad 2026-10-31.
import KOMMUN_COORDS from '@/lib/leads/kommun-coords.json'
import type { LeadResult } from '@/lib/types'
import { isPlaceOnlyName, MISSING_COMPANY_NAME } from '@/lib/leads/companyName'
import { compareSize, matchesSizeFilter, sizeGroup, sizeRank, type SizeFilter, type SizeSort } from '@/lib/leads/scbSize'

// Adapter för SCB:s allmänna företagsregister (API v1, https://apiafr.scb.se/swagger/v1/swagger.json).
// Endast server: nyckeln läses från SCB_API_KEY och skickas i headern X-API-Key.
// Fältnamnen följer OpenAPI-specifikationen. Inga fält hittas på: saknas ett värde blir det tomt.
//
// Begränsningar enligt SCB: högst 5 anrop/s per nyckel, högst 5 000 rader per anrop (cursor-paginering),
// filter på EN dimension per anrop (kommun ELLER näringsgren), ingen webbplats i registret,
// telefon och e-post bara i "full"-anropen. API:t är stängt 04:00–04:30 varje natt.

export const SCB_BASE_URL = 'https://apiafr.scb.se/v1'
const PAGE_LIMIT = 5000
const MAX_ROWS_SCANNED = 20_000 // högst 4 sidor per sökning
const MAX_SNI_CODES = 5
const MAX_RESULTS = 20
const CODE_TABLE_TTL_MS = 24 * 60 * 60 * 1000
// SCB svarar på listsidor (upp till 5 000 rader) på 2–15 s, ibland mer. Korta anrop (count, uppslag) är snabba.
const LIST_TIMEOUT_MS = 45_000
const DEFAULT_TIMEOUT_MS = 15_000
// Genomsökningen avbryts efter så här lång tid; resultatet markeras då som begränsat
const SCAN_DEADLINE_MS = 60_000
// Detaljuppslag (telefon/e-post) görs inte efter så här lång total tid – hela sökningen ryms då i maxDuration (120 s)
const DETAILS_DEADLINE_MS = 80_000
// Gemensam takt för alla serverinstanser (SCB tillåter 5 anrop/s per nyckel): minst 300 ms mellan anropen,
// alltså högst 4 anrop inom varje sekund (även över fönstergränser) och i snitt ≈ 3,3 per sekund
const GLOBAL_SPACING_MS = 300
// Längre väntan i kön än så här ger ett tillfälligt fel i stället för ett sent anrop
const GLOBAL_MAX_WAIT_MS = 10_000
// 429 från SCB: väntetid när Retry-After saknas, och högst ett nytt försök (bara i en sökning, bara om väntan är
// högst RATE_LIMIT_MAX_RETRY_WAIT_MS och minst RETRY_MARGIN_MS av sökningens tidsgräns återstår efter väntan)
const RATE_LIMIT_DEFAULT_WAIT_SEC = 5
// Under GLOBAL_MAX_WAIT_MS, så att det nya försöket får en plats i kön efter pausen
const RATE_LIMIT_MAX_RETRY_WAIT_MS = 8_000
const RETRY_MARGIN_MS = 15_000

export class ScbError extends Error {
  /** status 0 = inget HTTP-svar (tidsgräns eller nätverksfel). path innehåller aldrig nyckeln. */
  constructor(public status: number, message: string, public path = '', public detail = '', public retryAfterSec: number | null = null) {
    super(message)
  }
  /** Tillfälligt fel (för många anrop, serverfel, inget svar) – kan prövas igen senare. */
  get temporary(): boolean { return this.status === 0 || this.status === 429 || this.status >= 500 }
}

/** Zoltras egen kö (inte SCB) var full – path för att skilja den från SCB:s 429 i loggarna */
const THROTTLE_PATH = 'zoltra:throttle'

/**
 * Orsakskod för loggar: throttled = Zoltras egen takt, rate_limited = SCB:s 429, auth = nyckeln nekad/spärrad (401/403),
 * timeout, network, server_error (5xx), http_error (övriga 4xx), config (nyckel saknas), internal (inte ett SCB-fel).
 */
export function scbErrorKind(err: unknown): string {
  if (!(err instanceof ScbError)) return 'internal'
  if (err.path === THROTTLE_PATH) return 'throttled'
  if (err.status === 429) return 'rate_limited'
  if (err.status === 401 || err.status === 403) return 'auth'
  if (err.status >= 500) return 'server_error'
  if (err.status > 0) return 'http_error'
  if (err.message.includes('SCB_API_KEY')) return 'config'
  return err.message.includes('tidsgräns') ? 'timeout' : 'network'
}

// ─── Svarsformat enligt OpenAPI-specifikationen ────────────────────────────

interface NaringsgrenData { rangordning?: number; naringsgren?: string; andelProcent?: number; avdelningsKod?: string }
interface PostAdressData { gatuAdress?: string; coAdress?: string; postNr?: string; postOrt?: string }
interface BelagenhetsadressData { lan?: string; kommun?: string; bGatuAdress?: string; bPostNr?: string; bPostOrt?: string }

export interface AePartialData {
  cfarNr: number
  peOrgNr?: string
  ben?: string
  primarNaringsgren?: NaringsgrenData
  postAdress?: PostAdressData
  belagenhetsadress?: BelagenhetsadressData
  aeStat?: string
  anstKl?: string
  reklamSparrTyp?: number | null
  telefonSparrTyp?: number | null
  epostSparrTyp?: number | null
}

export interface AeFullData extends Omit<AePartialData, 'aeStat' | 'anstKl' | 'primarNaringsgren'> {
  aeStat?: number
  anstKl?: number
  tel?: string
  epost?: string
  naringsgrenar?: NaringsgrenData[]
}

interface CollectionResponse { pagination?: { nextCursorId?: number; limit?: number; hasMore?: boolean }; arbetsstallen?: AePartialData[] }
interface KodData { kod: string | number; klartext: string }

// ─── Transport ──────────────────────────────────────────────────────────────

let nextSlot = 0
// Till och med denna tid har SCB bett oss vänta (429) – lokalt i processen; den gemensamma pausen ligger i databasen
let pausedUntil = 0
/** Högst ett anrop per intervall i denna process (SCB tillåter 5/s per nyckel). Gäller inte mellan instanser. */
async function throttle(): Promise<void> {
  const interval = Number(process.env.ZOLTRA_SCB_MIN_INTERVAL_MS ?? 220)
  if (interval > 0) await globalSlot()
  const now = Date.now()
  const wait = Math.max(0, nextSlot - now)
  nextSlot = Math.max(now, nextSlot) + interval
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
}

/**
 * Testdata används i lokalt mockläge om ingen SCB-nyckel finns, eller med ZOLTRA_SCB_MOCK=1.
 * Med nyckel hämtas riktiga SCB-uppgifter även när Google och Claude är mockade (SCB tar ingen avgift).
 */
export function scbUsesMock(): boolean {
  return isMockMode() && (!process.env.SCB_API_KEY || process.env.ZOLTRA_SCB_MOCK === '1')
}

/**
 * Reserverar nästa lediga tid i den gemensamma takten (databasen) och väntar till dess. Varje reservation ligger
 * minst GLOBAL_SPACING_MS efter den förra, oavsett serverinstans – till skillnad från ett fast fönster kan
 * anrop inte klumpas ihop vid fönstergränsen. Ingen avfrågning: en databasfråga per anrop.
 */
async function globalSlot(): Promise<void> {
  let waitMs: number
  try {
    const row = await queryOne<{ wait_ms: number }>(
      `INSERT INTO api_rate_limits (key, window_start, count) VALUES ('scb:slot', clock_timestamp(), 1)
       ON CONFLICT (key) DO UPDATE SET count = 1,
         window_start = GREATEST(api_rate_limits.window_start + $1::interval, clock_timestamp())
       RETURNING GREATEST(0, CEIL(EXTRACT(EPOCH FROM (window_start - clock_timestamp())) * 1000))::int AS wait_ms`,
      [`${GLOBAL_SPACING_MS} milliseconds`]
    )
    waitMs = Number(row?.wait_ms ?? 0)
  } catch (err) {
    // Databasen nås inte: den lokala takten gäller bara i denna instans och kan inte hålla SCB:s gräns över
    // flera instanser – därför inget anrop (fail closed), utan ett tillfälligt fel som kan prövas igen
    console.error('[zoltra] SCB-takt kunde inte kontrolleras:', (err as { code?: string })?.code ?? (err as Error)?.name ?? 'okänt fel')
    throw new ScbError(503, 'SCB-takten kunde inte kontrolleras (databasen svarar inte)', THROTTLE_PATH)
  }
  if (waitMs > GLOBAL_MAX_WAIT_MS) throw new ScbError(429, 'SCB-anropen begränsas av Zoltra (för många samtidiga sökningar)', THROTTLE_PATH, '', Math.ceil(waitMs / 1000))
  if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs))
}

/**
 * Gemensam paus efter 429: nästa lediga tid i den gemensamma kön flyttas fram, så att alla serverinstanser som delar
 * databasen väntar (instanser med en annan databas, t.ex. en annan miljö, påverkas inte). Även den lokala kön pausas.
 */
async function pauseScb(sec: number): Promise<void> {
  const until = Date.now() + sec * 1000
  pausedUntil = Math.max(pausedUntil, until)
  nextSlot = Math.max(nextSlot, until)
  if (Number(process.env.ZOLTRA_SCB_MIN_INTERVAL_MS ?? 220) <= 0) return
  await queryOne(
    `INSERT INTO api_rate_limits (key, window_start, count) VALUES ('scb:slot', clock_timestamp() + $1::interval, 1)
     ON CONFLICT (key) DO UPDATE SET window_start = GREATEST(api_rate_limits.window_start, clock_timestamp() + $1::interval)`,
    [`${sec} seconds`]
  ).catch(err => console.error('[zoltra] SCB-paus kunde inte sparas:', (err as { code?: string })?.code ?? (err as Error)?.name ?? 'okänt fel'))
}

// Sökningens tidsgräns (epoch ms) för ett eventuellt nytt försök efter 429. Utanför en sökning görs inget nytt försök.
const searchDeadline = new AsyncLocalStorage<number>()
export function runWithScbDeadline<T>(deadlineAt: number, work: () => Promise<T>): Promise<T> {
  return searchDeadline.run(deadlineAt, work)
}

/** Väntetid i ms före det enda nya försöket efter 429, eller null när inget nytt försök ska göras. */
export function rateLimitRetryDelayMs(retryAfterSec: number | null, deadlineAt: number | undefined, now = Date.now()): number | null {
  if (deadlineAt === undefined) return null
  const waitMs = (retryAfterSec ?? RATE_LIMIT_DEFAULT_WAIT_SEC) * 1000
  return waitMs <= RATE_LIMIT_MAX_RETRY_WAIT_MS && now + waitMs + RETRY_MARGIN_MS <= deadlineAt ? waitMs : null
}

/** Retry-After i sekunder (heltal eller HTTP-datum), avrundat uppåt och minst 1. Null om headern saknas eller är ogiltig. */
function parseRetryAfter(header: string | null): number | null {
  const value = header?.trim()
  if (!value) return null
  const sec = /^\d+$/.test(value) ? Number(value) : (Date.parse(value) - Date.now()) / 1000
  return Number.isFinite(sec) ? Math.max(1, Math.ceil(sec)) : null
}

/** Sökväg för loggar: organisationsnummer (kan vara personnummer för enskild firma) tas bort */
const safePath = (path: string) => path.replace(/\/juridiskaenheter\/[^/?]+/, '/juridiskaenheter/*')

export async function scbGet<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await scbGetOnce<T>(path)
    } catch (err) {
      if (!(err instanceof ScbError) || err.status !== 429 || err.path === THROTTLE_PATH) throw err
      const waitSec = err.retryAfterSec ?? RATE_LIMIT_DEFAULT_WAIT_SEC
      await pauseScb(waitSec)
      const delay = attempt === 0 ? rateLimitRetryDelayMs(err.retryAfterSec, searchDeadline.getStore()) : null
      console.warn('[zoltra] SCB 429:', { status: 429, kind: 'rate_limited', retryAfterSec: err.retryAfterSec, pauseSec: waitSec, attempt: attempt + 1, retry: delay !== null, path: safePath(path) })
      if (delay === null) throw err
      // Det nya försöket tar en ny plats i kön efter pausen, så samtidiga anrop försöker inte igen samtidigt
    }
  }
}

async function scbGetOnce<T>(path: string): Promise<T> {
  const counter = callCounter.getStore()
  if (counter) counter.calls++
  let res: Response
  if (scbUsesMock()) {
    res = mockScbResponse(path)
  } else {
    const key = process.env.SCB_API_KEY
    if (!key) throw new ScbError(0, 'SCB_API_KEY saknas')
    await throttle()
    // Ett anrop som redan väntade i kön när SCB svarade 429 väntar ut pausen och tar en ny plats i kön
    if (pausedUntil > Date.now()) await throttle()
    const timeoutMs = path.includes('limit=') ? LIST_TIMEOUT_MS : DEFAULT_TIMEOUT_MS
    res = await fetch(`${SCB_BASE_URL}${path}`, {
      headers: { 'X-API-Key': key, Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((err: Error) => {
      const kind = err?.name === 'TimeoutError' ? `tidsgräns ${timeoutMs / 1000} s` : `nätverksfel (${err?.name ?? 'okänt'})`
      throw new ScbError(0, `SCB svarade inte: ${kind}`, path)
    })
  }
  if (!res.ok) {
    // SCB:s felbesked (ProblemDetails: title/detail) – innehåller inga nycklar
    const problem = await res.json().catch(() => null) as { title?: string; detail?: string } | null
    throw new ScbError(res.status, `SCB svarade ${res.status}`, path, [problem?.title, problem?.detail].filter(Boolean).join(': ').slice(0, 200),
      parseRetryAfter(res.headers.get('retry-after')))
  }
  return res.json() as Promise<T>
}

// ─── Kodtabeller (cachas ett dygn per process) ─────────────────────────────

const codeTables = new Map<string, { at: number; rows: KodData[] }>()

async function codeTable(name: string): Promise<KodData[]> {
  const cached = codeTables.get(name)
  if (cached && Date.now() - cached.at < CODE_TABLE_TTL_MS) return cached.rows
  // Ett nytt försök vid nätverksfel (inget HTTP-svar) – kodtabeller är rena läsanrop och cachas sedan ett dygn
  const rows = await scbGet<KodData[]>(`/kodtabeller/${name}`).catch(async err => {
    if (!(err instanceof ScbError && err.status === 0)) throw err
    await new Promise(resolve => setTimeout(resolve, 500))
    return scbGet<KodData[]>(`/kodtabeller/${name}`)
  })
  const list = Array.isArray(rows) ? rows : []
  codeTables.set(name, { at: Date.now(), rows: list })
  return list
}

export function clearScbCache() { codeTables.clear(); nextSlot = 0; pausedUntil = 0; registerUpdated = null }

const normalize = (s: string) => s.toLowerCase().normalize('NFC').replace(/é/g, 'e').replace(/\bkaf/g, 'caf').replace(/\s+kommun$/, '').trim()
// Enkel stamning av svenska plural-/bestämda former ("restauranger" → "restaurang")
const stem = (s: string) => s.replace(/(erna|arna|orna|ernas|er|ar|or|na|en)$/, '')

export async function findKommun(city: string): Promise<{ kod: string; namn: string } | null> {
  const wanted = normalize(city)
  if (!wanted) return null
  const rows = await codeTable('kommunkoder')
  const hit = rows.find(r => normalize(r.klartext) === wanted) ?? rows.find(r => normalize(r.klartext).startsWith(wanted))
  return hit ? { kod: String(hit.kod), namn: hit.klartext } : null
}

// Vanliga sökord → SNI 2025-koder, kontrollerade mot SCB:s kodtabell 28 oktober 2026 och mot SCB:s
// SNI 2025-struktur (scb.se/sni2025) 9 november 2026. SCB:s klartexter saknar ofta vardagsorden
// (t.ex. "bageri", "kafé"); övriga ord matchas mot klartexten. Nycklar med två ord matchas före enstaka ord.
const SNI_SYNONYMS: Record<string, string[]> = {
  restaurang: ['56110', '56120'],
  restaurant: ['56110', '56120'],
  krog: ['56110', '56120'],
  cafe: ['56110'], // kaféer ingår i restaurangverksamhet
  cafes: ['56110'],
  cafeet: ['56110'], // "kaféet"
  cafeteria: ['56110'],
  cafeteri: ['56110'], // "kafeterior"
  caffebar: ['56110'], // "kaffebar(er)"
  fika: ['56110'],
  fik: ['56110'], // "fik", "fikor"
  pizzeria: ['56110'],
  pizzeri: ['56110'], // "pizzerior"
  pizzerian: ['56110'],
  bar: ['56300'],
  bageri: ['10710', '47241'],
  konditori: ['10710', '47241'],
  frisör: ['96210'],
  frisörsalong: ['96210'], // 96.210 Frisörer och barberare
  skönhetssalong: ['96220'],
  bilverkstad: ['95311', '95312'],
  'mekanisk verkstad': ['25530'], // 25.530 Metallegoarbeten (Machining of metals)
  'mekaniska verkstad': ['25530'], // "mekaniska verkstäder"
  tandläkare: ['86230'],
  städfirma: ['81210', '81221', '81230'],
  städ: ['81210', '81221', '81230'],
  lokalvård: ['81210'],
  bygg: ['41000', '43320', '43999'],
  byggföretag: ['41000', '43320', '43999'],
  snickare: ['43320'],
  redovisning: ['69201'],
  redovisningsbyrå: ['69201'],
  bokföring: ['69201'],
  mäklare: ['68310'],
  // Fastighetsbolag äger och hyr ut: 68.201 bostäder, 68.202 industrilokaler, 68.203 andra lokaler
  fastighetsbolag: ['68201', '68202', '68203'],
  bostadsrättsförening: ['68204'], // 68.204 Förvaltning i bostadsrättsföreningar
  brf: ['68204'],
  fastighetsmäklare: ['68310'],
  advokat: ['69101', '69102'],
  advokatbyrå: ['69101', '69102'],
  jurist: ['69101', '69102'],
  hotell: ['55101', '55103'],
  gym: ['93130'],
  elektriker: ['43210'],
  elfirma: ['43210'],
  rörmokare: ['43229'],
  vvs: ['43229'],
  målare: ['43341'],
  måleri: ['43341'],
  livsmedelsbutik: ['47111', '47112'],
  matbutik: ['47111', '47112'],
  blomsterhandel: ['47761'],
  florist: ['47761'],
  'it-konsult': ['62100', '62201'],
  it: ['62100', '62201'],
  webbyrå: ['62100', '62201'],
  reklambyrå: ['73111'],
  åkeri: ['49410'],
}

// För allmänna ord som aldrig matchas fritt mot SCB:s klartexter ("service" gav t.ex. boenden med särskild service)
const GENERIC_TERMS = new Set(['service', 'företag', 'handel', 'personal', 'mat', 'kök', 'butik', 'verksamhet', 'tjänst', 'firma', 'bolag'])
const MIN_FREE_TEXT_LENGTH = 4
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Ord som inte är en (entydig) bransch. De matchas aldrig fritt mot klartexterna ("kontor" gav annars t.ex.
// kontorsmaskiner) och visas för användaren med en förklaring. Tvetydiga ord ger bara förslag som inte är förvalda.
// wholeTerm: gäller bara när hela sökordet är ordet ("tillverkning", men inte "tillverkning av möbler").
type SpecialTerm = { kind: 'workplace' | 'broad' | 'ambiguous'; note: string; suggest?: string[]; wholeTerm?: true }
// Exempel på tillverkning som går att välja (aldrig förvalda). Koderna visas bara om de finns i SCB:s kodtabell.
// 25.400 Smidning och formning av metall och pulvermetallurgi, 25.510 Beläggning och överdragning av metall,
// 25.530 Metallegoarbeten (SCB:s SNI 2025-register), 10.710 bagerier
const METAL_CODES = ['25400', '25510', '25530']
const MANUFACTURING_EXAMPLES = [...METAL_CODES, '10710']
const MANUFACTURING: SpecialTerm = {
  kind: 'broad',
  note: 'Vilken typ av tillverkning söker du? Välj bland exemplen eller ange vad företagen tillverkar, t.ex. mekanisk verkstad eller bageri.',
  suggest: MANUFACTURING_EXAMPLES,
}
const SPECIAL_TERMS: Record<string, SpecialTerm> = {
  kontor: { kind: 'workplace', note: 'Kontor är en typ av arbetsplats, inte en bransch. Ange vilka branscher företagen har, t.ex. redovisningsbyrå eller IT-konsult.' },
  verkstad: { kind: 'ambiguous', note: 'Kan betyda bilverkstad eller mekanisk verkstad. Välj bland de föreslagna branscherna eller skriv bilverkstad eller mekanisk verkstad.', suggest: ['95311', '95312', '25530'] },
  tillverkningsindustri: MANUFACTURING,
  tillverkningsföretag: MANUFACTURING,
  industriföretag: MANUFACTURING,
  industri: MANUFACTURING,
  tillverkning: { ...MANUFACTURING, wholeTerm: true },
  tillverkare: { ...MANUFACTURING, wholeTerm: true },
  // Samlingsbegrepp: flera metallbranscher föreslås, ingen väljs automatiskt
  metallbearbetning: { kind: 'ambiguous', note: 'Metallbearbetning omfattar flera branscher. Välj de som passar bland förslagen.', suggest: METAL_CODES },
  hantverkare: { kind: 'broad', note: 'För brett. Ange vilket hantverk, t.ex. elektriker, rörmokare, målare eller snickare.' },
}

// Ordformer som jämförs med nycklarna: grundform, enkel stamning och "-städer" → "-stad" ("bilverkstäder").
// Ett avslutande bindestreck tas bort ("restaurang- och caféföretag" delas till "restaurang-").
const wordForms = (word: string) => {
  const w = word.replace(/-+$/, '')
  return Array.from(new Set([word, w, stem(w), w.replace(/städer$/, 'stad')]))
}

/** Nycklar (ett eller två ord) som förekommer som hela ord i sökordet. Längre nycklar först; ett ord används en gång. */
function phraseHits<T>(term: string, table: Record<string, T>): { key: string; value: T }[] {
  const words = term.split(/[^a-zåäö0-9-]+/).filter(Boolean)
  const used = new Set<number>()
  const hits: { key: string; value: T }[] = []
  for (const size of [2, 1]) {
    for (let i = 0; i + size <= words.length; i++) {
      if (Array.from({ length: size }, (_, j) => i + j).some(j => used.has(j))) continue
      const formsPerWord = words.slice(i, i + size).map(wordForms)
      const keys = size === 1 ? formsPerWord[0] : formsPerWord[0].flatMap(a => formsPerWord[1].map(b => `${a} ${b}`))
      const key = keys.find(k => Object.prototype.hasOwnProperty.call(table, k))
      if (key === undefined) continue
      hits.push({ key, value: table[key] })
      for (let j = i; j < i + size; j++) used.add(j)
    }
  }
  return hits
}

/** Hur ett sökord tolkades, för återkopplingen i förhandsvisningen */
export type TermStatus = 'matched' | 'text' | 'ambiguous' | 'workplace' | 'broad' | 'typo' | 'unmatched'
export interface TermInterpretation { term: string; status: TermStatus; codes: string[]; note?: string; suggestions?: string[] }

// Stavningsförslag ("resturang" → "restaurang") görs mot de kontrollerade synonymerna, de särskilda orden och långa ord
// i SCB:s klartexter, och används aldrig automatiskt: användaren bekräftar förslaget, som då söks som ett vanligt
// sökord. Interna ordformer och korta ord (där ett stavfel lätt blir ett annat ord, t.ex. "fiska" → "fika") föreslås inte.
const TYPO_EXCLUDED = new Set(['cafes', 'cafeet', 'cafeteri', 'caffebar', 'pizzeri', 'pizzerian'])
const TYPO_DISPLAY: Record<string, string> = { cafeteria: 'kafeteria' }
const MIN_TYPO_LENGTH = 5
const MIN_KLARTEXT_TYPO_LENGTH = 8
const MIN_TYPO_SIMILARITY = 0.75
const MAX_TYPO_SUGGESTIONS = 3
/** Tillåtna fel efter det kortaste ordets längd: 5–7 tecken ett, 8–11 två, från 12 tecken tre */
const maxTypoEdits = (len: number) => (len >= 12 ? 3 : len >= 8 ? 2 : 1)

/** Redigeringsavstånd med byte av två intilliggande tecken ("restarnag"), avbrutet över max. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[a.length][b.length]
}

// Branschord i målgruppsbeskrivningen: bara kontrollerade synonymer, även i sammansättningar med "-företag" m.fl.
// ("IT-konsultföretag" → it-konsult, "redovisningsbyråer" → redovisningsbyrå). Visningsform för interna nycklar.
const AUDIENCE_SUFFIX = /(företag|företagen|bolag|bolagen|firma|firmor|firmorna)$/
const AUDIENCE_DISPLAY: Record<string, string> = { cafe: 'kafé', cafes: 'kafé', cafeet: 'kafé', cafeteri: 'kafeteria', caffebar: 'kaffebar', pizzeri: 'pizzeria', pizzerian: 'pizzeria', 'mekaniska verkstad': 'mekanisk verkstad' }

/**
 * Föreslagna sökbranscher ur företagsprofilens fria målgruppsbeskrivning ("Vilka kunder vill du nå?"). Bara ord som
 * är kontrollerade synonymer med koder i SCB:s kodtabell föreslås – aldrig lösryckta ord eller fritext. Ett förslag
 * per kodgrupp, högst fem. Förslagen fylls aldrig i automatiskt; användaren väljer dem.
 */
export async function audienceIndustries(audience: string): Promise<string[]> {
  const text = normalize(audience.slice(0, 500))
  if (!text) return []
  const byCode = new Map((await codeTable('naringsgrenkoder')).map(r => [String(r.kod), r.klartext]))
  const groups = new Set<string>()
  const out: string[] = []
  const add = (key: string) => {
    const codes = SNI_SYNONYMS[key].filter(kod => byCode.has(kod))
    const group = codes.join(',')
    if (!codes.length || groups.has(group) || out.length >= MAX_SNI_CODES) return
    groups.add(group)
    out.push(AUDIENCE_DISPLAY[key] ?? key)
  }
  // Hela ord och tvåordsnycklar som i branschfältet ("mekaniska verkstäder")
  for (const { key } of phraseHits(text, SNI_SYNONYMS)) add(key)
  // Sammansättningar: "it-konsultföretag" → "it-konsult", "redovisningsföretag" → "redovisning"
  for (const word of text.split(/[^a-zåäö0-9-]+/)) {
    const rest = stem(word).replace(AUDIENCE_SUFFIX, '').replace(/-+$/, '')
    if (rest === word || rest.length < 2) continue
    const key = [rest, rest.replace(/s$/, '')].flatMap(wordForms).find(k => Object.prototype.hasOwnProperty.call(SNI_SYNONYMS, k))
    if (key) add(key)
  }
  return out
}

/** Långa ord i SCB:s klartexter (t.ex. "metallegoarbeten"), som stavningsförslag kan jämföras med */
function klartextWords(rows: KodData[]): string[] {
  const words = new Set(rows.flatMap(r => normalize(r.klartext).split(/[^a-zåäö]+/)))
  return Array.from(words).filter(w => w.length >= MIN_KLARTEXT_TYPO_LENGTH && !GENERIC_TERMS.has(w))
}

/**
 * Troliga stavningar av ett känt ord: samma första bokstav, högst ett till tre fel efter ordlängden och minst 75 %
 * likhet. Synonymer med samma koder räknas som ett förslag. Ger flera ord lika nära träff visas alla som alternativ
 * (högst tre, synonymer först); är inget tillräckligt nära blir det inget förslag.
 */
function typoSuggestions(term: string, byCode: Map<string, string>, rows: KodData[]): string[] {
  const words = term.split(/[^a-zåäö0-9-]+/).filter(Boolean)
  const candidates: { key: string; group: string; klartext?: true }[] = [
    ...Object.entries(SNI_SYNONYMS)
      .filter(([key, codes]) => key.length >= MIN_TYPO_LENGTH && !key.includes(' ') && !TYPO_EXCLUDED.has(key) && codes.some(kod => byCode.has(kod)))
      .map(([key, codes]) => ({ key, group: codes.join(',') })),
    ...Object.keys(SPECIAL_TERMS).filter(key => key.length >= MIN_TYPO_LENGTH).map(key => ({ key, group: key })),
    ...klartextWords(rows).map(key => ({ key, group: key, klartext: true })),
  ]
  const best = new Map<string, { key: string; dist: number }>() // per kodgrupp
  for (const word of words) {
    const forms = wordForms(word).filter(f => f.length >= MIN_TYPO_LENGTH)
    for (const { key, group, klartext } of candidates) {
      let dist = Infinity
      for (const f of forms) {
        if (f[0] !== key[0]) continue
        // Ord ur klartexterna är inga kontrollerade branschord: ett fel färre ("försäljning" blir inte "försörjning")
        const max = maxTypoEdits(Math.min(f.length, key.length)) - (klartext ? 1 : 0)
        const d = editDistance(f, key, max)
        if (d <= max && 1 - d / Math.max(f.length, key.length) >= MIN_TYPO_SIMILARITY) dist = Math.min(dist, d)
      }
      if (dist === 0 || dist === Infinity) continue
      const prev = best.get(group)
      if (!prev || dist < prev.dist) best.set(group, { key, dist })
    }
  }
  const all = Array.from(new Map(Array.from(best.values()).map(s => [TYPO_DISPLAY[s.key] ?? s.key, s])).values())
  const nearest = Math.min(...all.map(s => s.dist))
  return all.filter(s => s.dist === nearest).slice(0, MAX_TYPO_SUGGESTIONS).map(s => TYPO_DISPLAY[s.key] ?? s.key)
}

/**
 * Näringsgrenskoder (SNI) för sökorden. Kontrollerade synonymer samlas först för alla sökord och har alltid
 * företräde; de hittas som hela ord även i längre beskrivningar ("små byggföretag"). Ord utan synonym matchas
 * sedan mot klartexten, bara som hela ord eller ordbörjan. Finns det synonymträffar är fritextträffarna bara
 * förslag (optional) som användaren själv får välja till, liksom förslagen för tvetydiga ord.
 */
export async function findNaringsgrenar(terms: string[]): Promise<{ kod: string; namn: string; optional?: true }[]> {
  return (await interpretNaringsgrenar(terms)).branches
}

/** Som findNaringsgrenar, och dessutom hur varje sökord tolkades (visas för användaren före sökningen). */
export async function interpretNaringsgrenar(terms: string[]): Promise<{
  branches: { kod: string; namn: string; optional?: true }[]
  terms: TermInterpretation[]
}> {
  const rows = await codeTable('naringsgrenkoder')
  const byCode = new Map(rows.map(r => [String(r.kod), r.klartext]))
  const words = terms.map(term => { const n = normalize(term); return { term: term.trim(), n, t: stem(n) } })
  const controlled = new Map<string, string>()
  const freeText = new Map<string, string>()
  const suggested = new Map<string, string>()
  const result: TermInterpretation[] = []
  const unmatched: { t: string; out: TermInterpretation }[] = []
  for (const { term, n, t } of words) {
    const out: TermInterpretation = { term, status: 'unmatched', codes: [] }
    result.push(out)
    const known = Array.from(new Set(phraseHits(n, SNI_SYNONYMS).flatMap(h => h.value))).filter(kod => byCode.has(kod))
    // Kända sökord använder bara sina kontrollerade koder (t.ex. "restaurang" ger inte hotell med restaurangrörelse)
    if (known.length) {
      for (const kod of known) {
        if (!controlled.has(kod) && controlled.size < MAX_SNI_CODES) controlled.set(kod, byCode.get(kod)!)
        if (controlled.has(kod)) out.codes.push(kod)
      }
      if (out.codes.length) out.status = 'matched'
      else out.note = `Högst ${MAX_SNI_CODES} branscher per sökning – ta bort ett annat sökord för att få med detta.`
      continue
    }
    const hit = phraseHits(n, SPECIAL_TERMS)[0]
    const special = hit && (!hit.value.wholeTerm || wordForms(n).includes(hit.key)) ? hit.value : undefined
    if (special) {
      Object.assign(out, { status: special.kind, note: special.note })
      for (const kod of special.suggest ?? []) if (byCode.has(kod)) { suggested.set(kod, byCode.get(kod)!); out.codes.push(kod) }
    } else if (GENERIC_TERMS.has(n) || GENERIC_TERMS.has(t)) {
      Object.assign(out, { status: 'broad', note: 'För allmänt för att kopplas till en bransch.' })
    } else if (t.length >= MIN_FREE_TEXT_LENGTH) unmatched.push({ t, out })
  }
  for (const { t, out } of unmatched) {
    const wordStart = new RegExp(`(^|[^a-zåäö0-9])${escapeRegExp(t)}`)
    for (const r of rows) {
      if (controlled.size + freeText.size >= MAX_SNI_CODES) break
      const kod = String(r.kod)
      if (controlled.has(kod) || !wordStart.test(normalize(r.klartext))) continue
      if (!freeText.has(kod)) freeText.set(kod, r.klartext)
      out.codes.push(kod)
    }
    if (out.codes.length) out.status = 'text'
  }
  result.forEach((out, i) => {
    if (out.status !== 'unmatched' || out.note) return
    const suggestions = typoSuggestions(words[i].n, byCode, rows)
    if (suggestions.length) Object.assign(out, { status: 'typo', suggestions, note: `Menade du: ${suggestions.join(' eller ')}?` })
    else out.note = 'Kunde inte kopplas till någon bransch i SCB:s register.'
  })
  const optional = controlled.size > 0
  const free = Array.from(freeText, ([kod, namn]) => (optional ? { kod, namn, optional: true as const } : { kod, namn }))
  const used = new Set(Array.from(controlled.keys()).concat(Array.from(freeText.keys())))
  const room = Math.max(0, MAX_SNI_CODES - used.size)
  const branches = [
    ...Array.from(controlled, ([kod, namn]) => ({ kod, namn })),
    ...free,
    // Tvetydiga ord: aldrig förvalda, användaren väljer själv
    ...Array.from(suggested).filter(([kod]) => !used.has(kod)).slice(0, room).map(([kod, namn]) => ({ kod, namn, optional: true as const })),
  ]
  const shown = new Set(branches.map(b => b.kod))
  for (const out of result) out.codes = out.codes.filter(kod => shown.has(kod))
  return { branches, terms: result }
}

/**
 * Koder som betyder att en spärr INTE gäller. Bara värden som saknas eller vars klartext uttryckligen
 * säger "ingen spärr" räknas som ospärrade; allt annat (även okända koder) behandlas som spärrat.
 * VERIFIERA kodtabellernas innehåll mot SCB innan detta ändras.
 */
// Spärrkoderna (bara kod 1 tillåter) ligger i lib/leads/scbCodes.ts
export { isBlocked, SCB_UNBLOCKED_CODE }

/** Kända SNI-koder ur kodtabellen (t.ex. användarens val), högst MAX_SNI_CODES. Okända koder ignoreras. */
export async function resolveNaringsgrenar(codes: unknown): Promise<{ kod: string; namn: string }[]> {
  if (!Array.isArray(codes)) return []
  const byCode = new Map((await codeTable('naringsgrenkoder')).map(r => [String(r.kod), r.klartext]))
  const unique = Array.from(new Set(codes.filter((c): c is string => typeof c === 'string' && /^\d{5}$/.test(c))))
  return unique.filter(c => byCode.has(c)).slice(0, MAX_SNI_CODES).map(kod => ({ kod, namn: byCode.get(kod)! }))
}

/** När SCB:s register senast uppdaterades (api-info), cachas en timme. Null om det inte kan läsas. */
let registerUpdated: { at: number; value: string | null } | null = null
export async function registerUpdatedAt(): Promise<string | null> {
  if (registerUpdated && Date.now() - registerUpdated.at < 60 * 60 * 1000) return registerUpdated.value
  const info = await scbGet<{ senasteUppdateringsDatum?: string }>('/api-info').catch(() => null)
  registerUpdated = { at: Date.now(), value: info?.senasteUppdateringsDatum ?? null }
  return registerUpdated.value
}

/** scope: 'workplace' = registrerat för just arbetsstället (SCB), 'company' = gäller företaget (t.ex. webbplats, kan vara huvudkontor) */
export type ContactField = {
  value: string | null; status: 'verified' | 'unconfirmed' | 'missing' | 'blocked' | 'suppressed' | 'unverified'; source?: 'scb' | 'website'; scope?: 'workplace' | 'company'
  /** Adressen som är registrerad hos SCB, när en allmän kontaktadress från företagets webbplats visas i stället för en funktionsadress */
  registeredValue?: string
}

/** Telefon och e-post för ett arbetsställe, med spärrar respekterade. 'missing' = finns inte i registret. */
export async function getWorkplaceContact(cfarNr: number): Promise<{ phone: ContactField; email: ContactField; name: string; orgNr: string | null; place: string | null; street: string | null; postNr: string | null } | null> {
  let full: AeFullData
  try {
    full = await scbGet<AeFullData>(`/arbetsstallen/${cfarNr}/full`)
  } catch (err) {
    if (err instanceof ScbError && err.status === 404) {
      await recordWorkplaceCheck(cfarNr, 'not_found')
      return null
    }
    throw err
  }
  if (isNaturalPerson(full.peOrgNr)) return null
  // Spärrstatus från SCB:s eget svar (aldrig från klienten) – underlag för sparade leads (lib/leads/scbChecks.ts).
  // Enskilda näringsidkare sparas inte.
  await recordWorkplaceCheck(cfarNr, { reklam: full.reklamSparrTyp, telefon: full.telefonSparrTyp, epost: full.epostSparrTyp })
  // Reklamspärr (eller ej verifierad): inga kontaktuppgifter alls, i någon kanal
  if (isBlocked(full.reklamSparrTyp)) return null
  const tel = (full.tel ?? '').trim()
  const mail = (full.epost ?? '').trim()
  return {
    phone: isBlocked(full.telefonSparrTyp) ? { value: null, status: 'blocked' }
      : tel ? { value: tel, status: 'verified', source: 'scb', scope: 'workplace' } : { value: null, status: 'missing' },
    email: isBlocked(full.epostSparrTyp) ? { value: null, status: 'blocked' }
      : mail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) ? { value: mail, status: 'verified', source: 'scb', scope: 'workplace' } : { value: null, status: 'missing' },
    // För matchning mot företagets webbplats (skickas inte vidare). Samma namnval som i sökningen.
    name: (await workplaceName(full, await workplacePlaces(full)))?.name ?? '',
    orgNr: full.peOrgNr ?? null,
    place: full.belagenhetsadress?.bPostOrt ?? null,
    street: full.belagenhetsadress?.bGatuAdress ?? null,
    postNr: validPostNr(full.belagenhetsadress?.bPostNr),
  }
}

/** Det juridiska namnet hos SCB, eller tomt om det saknas eller inte kan hämtas. */
/**
 * Spärrkoderna för ett arbetsställe via uppslaget utan /full (inga telefonnummer eller e-postadresser hämtas), för
 * omkontrollen av sparade SCB-leads (lib/leads/scbRecheck.ts). Går genom den gemensamma kön (scbGet). 404 ger
 * 'not_found'; övriga fel kastas. Enskilda näringsidkare räknas som 'not_found' (deras uppgifter lämnas inte ut).
 */
export async function getWorkplaceBlocks(cfarNr: number): Promise<{ reklam: unknown; telefon: unknown; epost: unknown } | 'not_found'> {
  let row: AePartialData
  try {
    row = await scbGet<AePartialData>(`/arbetsstallen/${cfarNr}`)
  } catch (err) {
    if (err instanceof ScbError && err.status === 404) return 'not_found'
    throw err
  }
  if (!row || typeof row !== 'object' || isNaturalPerson(row.peOrgNr)) return 'not_found'
  return { reklam: row.reklamSparrTyp, telefon: row.telefonSparrTyp, epost: row.epostSparrTyp }
}

async function legalName(peOrgNr: string | undefined): Promise<string> {
  if (!peOrgNr) return ''
  return ((await scbGet<{ namn?: string }>(`/juridiskaenheter/${encodeURIComponent(peOrgNr)}`).catch(() => null))?.namn ?? '').trim()
}

/** Arbetsställets postort och kommunnamn (kodtabellen är cachad). */
async function workplacePlaces(row: { belagenhetsadress?: BelagenhetsadressData }, kommunNamn?: Map<string, string>): Promise<string[]> {
  const adr = row.belagenhetsadress
  const names = kommunNamn ?? new Map((await codeTable('kommunkoder').catch(() => [] as KodData[])).map(r => [String(r.kod), r.klartext]))
  return [adr?.bPostOrt ?? '', names.get(adr?.kommun ?? '') ?? ''].filter(Boolean)
}

/**
 * Namnet på ett arbetsställe: benämningen, utom när den saknas eller bara är arbetsställets postort eller kommun
 * ("FALKÖPING") – då det juridiska namnet, om uppslag tillåts. Null om inget tillförlitligt namn finns.
 */
export async function workplaceName(row: { ben?: string; peOrgNr?: string }, places: string[], lookup = true): Promise<{ name: string; nameSource: 'workplace' | 'legal' } | null> {
  const ben = (row.ben ?? '').trim()
  if (ben && !isPlaceOnlyName(ben, places)) return { name: ben, nameSource: 'workplace' }
  const legal = lookup ? await legalName(row.peOrgNr) : ''
  return legal && !isPlaceOnlyName(legal, places) ? { name: legal, nameSource: 'legal' } : null
}

/**
 * Postnumret om det är ett giltigt svenskt postnummer (fem siffror, första 1–9), annars null.
 * Registret kan innehålla platshållare som "00000"; de visas inte och används inte för matchning.
 */
export function validPostNr(postNr: string | null | undefined): string | null {
  const digits = (postNr ?? '').replace(/\s/g, '')
  return /^[1-9]\d{4}$/.test(digits) ? (postNr ?? '').trim() : null
}

/** Besöksadressen för visning: gata och ort behålls även när postnumret är ogiltigt. */
export function workplaceAddress(adr: { bGatuAdress?: string; bPostNr?: string; bPostOrt?: string } | undefined): string {
  const place = [validPostNr(adr?.bPostNr), adr?.bPostOrt?.trim()].filter(Boolean).join(' ')
  return [adr?.bGatuAdress?.trim(), place].filter(Boolean).join(', ')
}

/** Fysisk person (enskild näringsidkare): personnummer har månadssiffror 01–12, organisationsnummer ≥ 20. */
export function isNaturalPerson(peOrgNr: string | undefined): boolean {
  const digits = (peOrgNr ?? '').replace(/\D/g, '').slice(-10)
  if (digits.length !== 10) return true // okänt format: behandla som personuppgift
  return Number(digits.slice(2, 4)) < 20
}

// ─── Sökning ────────────────────────────────────────────────────────────────

async function count(path: string): Promise<number> {
  return (await scbGet<{ count?: number }>(`${path}/count`)).count ?? 0
}

async function scan(path: string, keep: (row: AePartialData) => boolean, deadline: number): Promise<{ rows: AePartialData[]; truncated: boolean }> {
  const rows: AePartialData[] = []
  let cursor: number | undefined
  let scanned = 0
  for (;;) {
    if (scanned > 0 && Date.now() > deadline) return { rows, truncated: true }
    const page = await scbGet<CollectionResponse>(`${path}?limit=${PAGE_LIMIT}${cursor != null ? `&cursorId=${cursor}` : ''}`)
    const items = page.arbetsstallen ?? []
    scanned += items.length
    rows.push(...items.filter(keep))
    const more = page.pagination?.hasMore === true && page.pagination.nextCursorId != null
    if (!more) return { rows, truncated: false }
    if (scanned >= MAX_ROWS_SCANNED) return { rows, truncated: true }
    cursor = page.pagination!.nextCursorId
  }
}

export interface ScbSearchResult {
  leads: LeadResult[]
  /** Kommunerna som söktes (sökkommunen först) */
  kommuner?: { kod: string; namn: string; km: number }[]
  /** Fler arbetsställen fanns än vad som genomsöktes */
  truncated: boolean
  excluded: { naturalPersons: number; advertisingBlocked: number }
}

const MAX_KOMMUNER = 8
const COORDS = KOMMUN_COORDS as unknown as Record<string, [number, number]>

function kmBetween(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180
  const h = Math.sin((b[0] - a[0]) * rad / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((b[1] - a[1]) * rad / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(h))
}

/**
 * Sökkommunen och de kommuner vars mittpunkt ligger inom radien (närmast först, högst MAX_KOMMUNER).
 * Avståndet är mellan kommunernas mittpunkter och därför ungefärligt. Saknas koordinater gäller bara sökkommunen.
 */
export async function kommunerWithinRadius(kommun: { kod: string; namn: string }, radiusKm: number): Promise<{ kod: string; namn: string; km: number }[]> {
  const origin = COORDS[kommun.kod]
  if (!origin || radiusKm <= 0) return [{ ...kommun, km: 0 }]
  const all = await codeTable('kommunkoder')
  const near = all
    .map(r => ({ kod: String(r.kod), namn: r.klartext, coords: COORDS[String(r.kod)] }))
    .filter(r => r.kod !== kommun.kod && r.coords)
    .map(r => ({ kod: r.kod, namn: r.namn, km: Math.round(kmBetween(origin, r.coords!)) }))
    .filter(r => r.km <= radiusKm)
    .sort((a, b) => a.km - b.km)
  return [{ ...kommun, km: 0 }, ...near].slice(0, MAX_KOMMUNER)
}

/**
 * Arbetsställen i kommunen (och närliggande kommuner inom radien) inom valda näringsgrenar.
 * size: storleksfiltret tillämpas på de redan hämtade raderna, före urvalet av de 20 (inga extra anrop).
 */
export async function searchScbWorkplaces(kommun: { kod: string; namn: string }, sni: { kod: string; namn: string }[], radiusKm = 0, size: SizeFilter = 'all', sort: SizeSort = 'standard'): Promise<ScbSearchResult> {
  const sniText = new Map(sni.map(s => [s.kod, s.namn]))
  const matchesSni = (r: AePartialData) => sni.some(s => (r.primarNaringsgren?.naringsgren ?? '').startsWith(s.kod))
  const kommuner = await kommunerWithinRadius(kommun, radiusKm)
  const kmByKommun = new Map(kommuner.map(k => [k.kod, k.km]))
  const matchesKommun = (r: AePartialData) => kmByKommun.has(r.belagenhetsadress?.kommun ?? '')

  // Filtrera på den minsta dimensionen hos SCB och på den andra här
  const kommunCounts = await Promise.all(kommuner.map(k => count(`/arbetsstallen/kommun/${encodeURIComponent(k.kod)}`)))
  const sniCounts = await Promise.all(sni.map(s => count(`/arbetsstallen/naringsgren/${encodeURIComponent(s.kod)}`)))
  const byKommun = kommunCounts.reduce((a, b) => a + b, 0) <= sniCounts.reduce((a, b) => a + b, 0)

  let candidates: AePartialData[] = []
  let truncated = false
  const started = Date.now()
  const deadline = started + SCAN_DEADLINE_MS
  if (byKommun) {
    // Närmast först: sökkommunen genomsöks alltid, grannkommunerna så länge tiden räcker
    for (const k of kommuner) {
      if (candidates.length && Date.now() > deadline) { truncated = true; break }
      const result = await scan(`/arbetsstallen/kommun/${encodeURIComponent(k.kod)}`, matchesSni, deadline)
      candidates.push(...result.rows)
      truncated ||= result.truncated
    }
  } else {
    for (const s of sni) {
      if (candidates.length && Date.now() > deadline) { truncated = true; break }
      const result = await scan(`/arbetsstallen/naringsgren/${encodeURIComponent(s.kod)}`, matchesKommun, deadline)
      candidates.push(...result.rows)
      truncated ||= result.truncated
    }
  }

  // Dubbletter (samma arbetsställe från flera listor eller sidor)
  const unique = Array.from(new Map(candidates.map(r => [r.cfarNr, r])).values())

  const aeStatRows = await codeTable('aestatkoder').catch(() => [] as KodData[])
  // Bara verksamma arbetsställen ("Är verksam"); utan kodtabell filtreras inte på status
  const active = new Set(aeStatRows.filter(r => /^\s*är verksam/i.test(r.klartext)).map(r => String(r.kod)))
  const excluded = { naturalPersons: 0, advertisingBlocked: 0 }
  const eligible = unique.filter(r => {
    if (active.size && !active.has(String(r.aeStat))) return false
    if (isNaturalPerson(r.peOrgNr)) { excluded.naturalPersons++; return false }
    if (isBlocked(r.reklamSparrTyp)) { excluded.advertisingBlocked++; return false }
    return matchesSizeFilter(r.anstKl, size)
  })

  // Närmast först (sökkommunen före grannkommuner), därefter storleksgrupp (1–49 anställda, 50+, 0 anställda,
  // okänd), giltig besöksadress före ogiltig, storleksklass (större först) och namn. Ingen relevansbedömning.
  const kmOf = (r: AePartialData) => kmByKommun.get(r.belagenhetsadress?.kommun ?? '') ?? 0
  const addressRank = (r: AePartialData) => (r.belagenhetsadress?.bGatuAdress?.trim() && validPostNr(r.belagenhetsadress?.bPostNr) ? 0 : 1)
  eligible.sort((a, b) => kmOf(a) - kmOf(b) || sizeGroup(a.anstKl) - sizeGroup(b.anstKl) || addressRank(a) - addressRank(b)
    || sizeRank(b.anstKl) - sizeRank(a.anstKl) || (a.ben ?? '').localeCompare(b.ben ?? '', 'sv') || a.cfarNr - b.cfarNr)
  // Samma företag (organisationsnummer) och samma adress = exakt dubblett; arbetsställen på olika adresser behålls
  const orgOf = (r: AePartialData) => (r.peOrgNr ?? '').replace(/\D/g, '').slice(-10)
  const addressKey = (r: AePartialData) => `${normalize(r.belagenhetsadress?.bGatuAdress ?? '')}|${(validPostNr(r.belagenhetsadress?.bPostNr) ?? '').replace(/\s/g, '')}`
  const seen = new Set<string>()
  const distinct = eligible.filter(r => {
    // Utan gatuadress går det inte att avgöra att två arbetsställen är samma – båda behålls
    const key = orgOf(r).length === 10 && r.belagenhetsadress?.bGatuAdress?.trim() ? `${orgOf(r)}|${addressKey(r)}` : `cfar:${r.cfarNr}`
    if (seen.has(key)) return false // första förekomsten behålls (närmast och störst enligt sorteringen)
    seen.add(key)
    return true
  })
  // Användarens sorteringsval ändrar bara ordningen, före begränsningen till 20: närmast först som ovan, sedan
  // arbetsställets storleksklass (okänd sist), giltig adress och namn. Dubblettvalet ovan påverkas inte.
  if (sort !== 'standard') {
    distinct.sort((a, b) => kmOf(a) - kmOf(b) || compareSize(a.anstKl, b.anstKl, sort) || addressRank(a) - addressRank(b)
      || (a.ben ?? '').localeCompare(b.ben ?? '', 'sv') || a.cfarNr - b.cfarNr)
  }
  const top = distinct.slice(0, MAX_RESULTS)
  // Antal arbetsställen per företag i sökområdet (bara säkra organisationsnummer)
  const workplacesPerOrg = new Map<string, number>()
  for (const r of distinct) if (orgOf(r).length === 10) workplacesPerOrg.set(orgOf(r), (workplacesPerOrg.get(orgOf(r)) ?? 0) + 1)

  // Storleksklass i klartext (finns bara om kodtabellen kan läsas)
  const sizeText = new Map((await codeTable('anstklkoder').catch(() => [] as KodData[])).map(r => [String(r.kod), r.klartext]))

  // Telefon och e-post hämtas INTE här (ett anrop per arbetsställe) utan efter att resultatet visats,
  // via getWorkplaceContact – då visas resultatet snabbare och bara för de företag som visas.
  const kommunNamn = new Map(kommuner.map(k => [k.kod, k.namn]))
  const leads: LeadResult[] = []
  for (const row of top) {
    const named = await workplaceName(row, await workplacePlaces(row, kommunNamn), Date.now() - started < DETAILS_DEADLINE_MS)
    const adr = row.belagenhetsadress
    const sniKod = row.primarNaringsgren?.naringsgren ?? ''
    const sniMatch = sni.find(s => sniKod.startsWith(s.kod))

    leads.push({
      id: `scb:${row.cfarNr}`,
      sourceId: 'scb',
      name: named?.name ?? MISSING_COMPANY_NAME,
      nameSource: named?.nameSource ?? 'missing',
      address: workplaceAddress(adr),
      phone: '',
      website: '', // finns inte i SCB:s register
      email: null,
      rating: null,
      reviewCount: null,
      googleMapsUrl: '',
      source: 'SCB:s företagsregister',
      distanceKm: null,
      isBestMatch: false,
      matchReason: null, // AI-bedömning görs inte för SCB-resultat
      industry: sniMatch ? sniText.get(sniMatch.kod) ?? null : null,
      industryCode: sniKod || null,
      // "Uppgift saknas" (kod 0) visas inte som storlek
      sizeClass: sizeGroup(row.anstKl) < 3 ? sizeText.get(String(Number(row.anstKl))) ?? null : null,
      contactStatus: 'pending',
      orgNr: orgOf(row).length === 10 ? `${orgOf(row).slice(0, 6)}-${orgOf(row).slice(6)}` : null,
      workplaceCount: orgOf(row).length === 10 ? workplacesPerOrg.get(orgOf(row)) ?? 1 : null,
    })
  }
  // Ingen "bästa matchning": SCB-resultat får ingen relevansbedömning, bara sorteringen ovan
  return { leads, truncated, excluded, kommuner }
}
