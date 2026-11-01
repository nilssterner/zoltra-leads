import { fetchPublicPage } from '@/lib/safeFetch'

// Kontaktuppgifter från företagets EGEN webbplats (gratis, inga betaltjänster). Inget gissas:
// - e-post bara från mailto-länkar eller adresser på webbplatsens egen domän,
// - telefon bara från tel:-länkar på sidan,
// - webbplats för SCB-företag bara från domänen i den e-post som är registrerad hos SCB, och bara om sidan
//   nämner företagets namn eller organisationsnummer (så att företag med liknande namn inte blandas ihop).

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
const BLOCKED_EMAIL_DOMAINS = ['sentry.io', 'wixpress.com', 'example.com', 'godaddy.com', 'schema.org', 'w3.org', 'cloudflare.com', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp']
const isBlocked = (email: string) => BLOCKED_EMAIL_DOMAINS.some(d => email.toLowerCase().includes(d))

// E-posttjänster där domänen inte är företagets webbplats
const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.se', 'outlook.com', 'outlook.se', 'live.com', 'live.se', 'msn.com',
  'icloud.com', 'me.com', 'yahoo.com', 'yahoo.se', 'telia.com', 'telia.se', 'bredband.net', 'bahnhof.se', 'comhem.se',
  'tele2.se', 'spray.se', 'passagen.se', 'glocalnet.net', 'home.se', 'mail.com', 'gmx.com', 'gmx.se', 'proton.me', 'protonmail.com',
])

/** E-post som faktiskt står på sidan (mailto eller samma domän). */
export function extractEmail(html: string, pageUrl: string): string | null {
  const mailto = html.match(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i)
  if (mailto && !isBlocked(mailto[1])) return mailto[1]
  const siteDomain = new URL(pageUrl).hostname.replace(/^www\./, '').toLowerCase()
  return (html.match(EMAIL_REGEX) ?? []).find(m => {
    const domain = m.split('@')[1].toLowerCase()
    return !isBlocked(m) && (domain === siteDomain || domain.endsWith(`.${siteDomain}`) || siteDomain.endsWith(`.${domain}`))
  }) ?? null
}

const isSwedishPhone = (raw: string) => /^(\+46|0046|0)\d{6,10}$/.test(raw.replace(/[^\d+]/g, ''))

/** Svenskt telefonnummer som står på sidan: en tel:-länk, eller ett nummer direkt efter "Tel/Telefon/Tfn/Ring". */
export function extractPhone(html: string): string | null {
  const link = /href=["']tel:([+\d\s()-]{7,20})["']/gi
  for (let m = link.exec(html); m; m = link.exec(html)) if (isSwedishPhone(m[1])) return m[1].trim()
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ')
  const labelled = /\b(?:tel|telefon|tfn|ring(?:\s+oss)?)\b\.?:?\s*((?:\+46|0)[\d\s()-]{6,16}\d)/gi
  for (let m = labelled.exec(text); m; m = labelled.exec(text)) if (isSwedishPhone(m[1])) return m[1].trim()
  return null
}

/** Hämtar e-post från en känd webbplats (används av Google Places-sökningen). */
export async function extractEmailFromWebsite(url: string): Promise<string | null> {
  const page = await fetchPublicPage(url).catch(() => null)
  return page ? extractEmail(page.text, page.url) : null
}

/** Möjlig webbplats från en registrerad e-postadress – null för vanliga e-posttjänster. */
export function websiteFromEmail(email: string | null | undefined): string | null {
  const domain = email?.split('@')[1]?.trim().toLowerCase()
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) || PERSONAL_EMAIL_DOMAINS.has(domain)) return null
  return `https://${domain}/`
}

// Jämförbar form: gemener, å/ä→a, ö→o, é→e, & → och, utan apostrofer, bolagsformer och skiljetecken
const fold = (s: string) => s.toLowerCase().replace(/[åä]/g, 'a').replace(/ö/g, 'o').replace(/[éè]/g, 'e').replace(/ü/g, 'u')
const LEGAL_FORMS = /\b(aktiebolag|ab|publ|handelsbolag|hb|kommanditbolag|kb|ekonomisk forening|ek\.? ?for\.?|enskild firma|i likvidation)\b/g
const normalizeName = (s: string) => fold(s)
  .replace(/\(testdata\)/g, '').replace(/['’´`]/g, '').replace(/&/g, ' och ')
  .replace(/[^a-z0-9]+/g, ' ').replace(LEGAL_FORMS, ' ').replace(/\s+/g, ' ').trim()

// Ord som inte särskiljer ett företag (bransch, allmänna ord) – räcker aldrig ensamma
const GENERIC_WORDS = new Set([
  'och', 'i', 'pa', 'av', 'the', 'and', 'sverige', 'sweden', 'svenska', 'nordic', 'group', 'gruppen', 'holding', 'service', 'services',
  'restaurang', 'restaurant', 'bageri', 'konditori', 'cafe', 'kafe', 'pizzeria', 'pizza', 'grill', 'bar', 'kok', 'catering', 'livs',
  'bygg', 'byggnad', 'el', 'vvs', 'maleri', 'stad', 'frisor', 'salong', 'konsult', 'konsulting', 'fastigheter', 'fastighet',
  'invest', 'trading', 'handel', 'butik', 'shop', 'hotell', 'hotel', 'centrum', 'center', 'norra', 'sodra', 'vastra', 'ostra',
  'krog', 'pub', 'deli', 'nytt', 'nya', 'gamla', 'lilla', 'stora', 'basta', 'gott', 'goda', 'svensk', 'lokal', 'city', 'torget',
])

/** Särskiljande ord i namnet (minst 4 tecken, inte allmänna ord eller orten). */
export function distinctiveTokens(name: string, place?: string | null): string[] {
  // Orten och dess böjningsformer ("Falköpings") särskiljer inte
  const placeWords = normalizeName(place ?? '').split(' ').filter(w => w.length >= 4)
  return normalizeName(name).split(' ').filter(t => t.length >= 4 && !GENERIC_WORDS.has(t) && !/^\d+$/.test(t)
    && !placeWords.some(p => t === p || t.startsWith(p)))
}

const pageText = (html: string) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&nbsp;|&#160;/g, ' ').replace(/&ouml;/g, 'ö').replace(/&auml;/g, 'ä').replace(/&aring;/g, 'å')

/**
 * Hur sidan styrker företaget:
 * - 'orgnr': organisationsnumret finns på sidan (starkast)
 * - 'name':  hela namnet (utan bolagsform) finns, och namnet har minst ett särskiljande ord
 * - 'token': ett särskiljande ord ur namnet finns (räcker bara för domäner som SCB kopplar till företaget)
 * Namn som bara är en ort eller allmänna ord matchar aldrig.
 */
export function companyMatch(html: string, name: string, orgNr: string | null | undefined, place?: string | null): 'orgnr' | 'name' | 'token' | null {
  const text = pageText(html)
  const org = (orgNr ?? '').replace(/\D/g, '').slice(-10)
  if (org.length === 10 && text.replace(/(\d)[\s-](?=\d)/g, '$1').includes(org)) return 'orgnr'
  const tokens = distinctiveTokens(name, place)
  if (!tokens.length) return null
  const page = ` ${normalizeName(text)} `
  const wanted = normalizeName(name)
  if (wanted.length >= 4 && page.includes(` ${wanted} `)) return 'name'
  // Alla särskiljande ord måste finnas, och minst ett ska vara tydligt (minst 5 tecken) – annars tvetydigt
  return tokens.some(t => t.length >= 5) && tokens.every(t => page.includes(` ${t} `)) ? 'token' : null
}

/** Nämner sidan företaget? Organisationsnummer eller hela, särskiljande namnet. */
export function pageMatchesCompany(html: string, name: string, orgNr: string | null | undefined): boolean {
  const m = companyMatch(html, name, orgNr)
  return m === 'orgnr' || m === 'name'
}

// ─── Åtkomstregler (robots.txt), cachas en timme per domän ─────────────────

const robotsCache = new Map<string, { at: number; rules: { allow: boolean; path: string }[] }>()

function parseRobots(txt: string): { allow: boolean; path: string }[] {
  // Gruppen för ZoltraBot om den finns, annars för *
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = []
  let current: (typeof groups)[number] | null = null
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim()
    const m = line.match(/^(user-agent|allow|disallow)\s*:\s*(.*)$/i)
    if (!m) continue
    const key = m[1].toLowerCase()
    if (key === 'user-agent') {
      if (!current || current.rules.length) groups.push(current = { agents: [], rules: [] })
      current.agents.push(m[2].toLowerCase())
    } else if (current && m[2]) current.rules.push({ allow: key === 'allow', path: m[2] })
  }
  return (groups.find(g => g.agents.some(a => a.includes('zoltrabot'))) ?? groups.find(g => g.agents.includes('*')))?.rules ?? []
}

/** Tillåter webbplatsens robots.txt att sidan hämtas? Saknas filen är hämtning tillåten. */
export async function robotsAllows(url: string): Promise<boolean> {
  const { origin, pathname } = new URL(url)
  let cached = robotsCache.get(origin)
  if (!cached || Date.now() - cached.at > 60 * 60 * 1000) {
    const robots = await fetchPublicPage(`${origin}/robots.txt`, 3000).catch(() => null)
    cached = { at: Date.now(), rules: robots ? parseRobots(robots.text) : [] }
    robotsCache.set(origin, cached)
  }
  // Längsta matchande regel vinner; * och $ stöds
  let best: { allow: boolean; path: string } | null = null
  for (const rule of cached.rules) {
    const re = new RegExp('^' + rule.path.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'))
    if (re.test(pathname) && (!best || rule.path.length > best.path.length)) best = rule
  }
  return best ? best.allow : true
}

export function clearRobotsCache() { robotsCache.clear() }

async function fetchAllowed(url: string) {
  return (await robotsAllows(url)) ? fetchPublicPage(url).catch(() => null) : null
}

// ─── Webbplats för ett företag ──────────────────────────────────────────────

const CONTACT_PATHS = ['kontakt', 'kontakta-oss']

/**
 * Högst två möjliga .se-domäner från företagsnamnet (t.ex. "Möss Bageri AB" → mossbageri.se, moss-bageri.se).
 * Inga kandidater för namn utan särskiljande ord (t.ex. bara en ort eller "Bageri AB").
 */
export function websitesFromName(name: string, place?: string | null): string[] {
  if (!distinctiveTokens(name, place).length) return []
  const words = normalizeName(name).split(' ').filter(Boolean)
  const joined = words.join('')
  if (joined.length < 4 || joined.length > 40) return []
  return Array.from(new Set([`https://${joined}.se/`, `https://${words.join('-')}.se/`]))
}

export type SiteResult =
  | { url: string; html: string; confidence: 'verified'; via: 'email' | 'name' }
  | { url: null; reason: 'no_company_email' | 'not_reachable' | 'not_confirmed' }

/**
 * Webbplats för ett företag. Kandidat: domänen i e-posten som är registrerad hos SCB, annars högst två domäner
 * från företagsnamnet (även med www.). Bara sidor som robots.txt tillåter hämtas: startsidan och vid behov en kontaktsida.
 * - Via SCB-e-postdomän: bekräftad om sidan visar organisationsnummer, hela namnet eller ett särskiljande ord ur namnet.
 * - Via namn: bekräftad BARA om sidan visar organisationsnumret. Ort eller allmänna ord räcker aldrig.
 */
export async function verifiedWebsite(email: string | null, name: string, orgNr: string | null | undefined, place?: string | null): Promise<SiteResult> {
  const fromEmail = websiteFromEmail(email)
  const candidates = fromEmail ? [{ url: fromEmail, via: 'email' as const }] : websitesFromName(name, place).map(url => ({ url, via: 'name' as const }))
  if (!candidates.length) return { url: null, reason: 'no_company_email' }
  let reason: 'not_reachable' | 'not_confirmed' = 'not_reachable'
  for (const candidate of candidates) {
    const home = await fetchAllowed(candidate.url) ?? await fetchAllowed(candidate.url.replace('https://', 'https://www.'))
    if (!home) continue
    const pages = [home.text]
    let match = companyMatch(home.text, name, orgNr, place)
    // Kontaktsidan om startsidan inte styrker företaget eller saknar kontaktuppgifter
    if (match !== 'orgnr' || !extractPhone(home.text) || !extractEmail(home.text, home.url)) {
      for (const path of CONTACT_PATHS) {
        const page = await fetchAllowed(new URL(path, home.url).toString())
        if (!page || new URL(page.url).hostname !== new URL(home.url).hostname) continue
        pages.push(page.text)
        const m = companyMatch(page.text, name, orgNr, place)
        const rank = { orgnr: 3, name: 2, token: 1 }
        if (m && (!match || rank[m] > rank[match])) match = m
        break
      }
    }
    const verified = match === 'orgnr' || (candidate.via === 'email' && match !== null)
    if (verified) return { url: home.url, html: pages.join('\n'), confidence: 'verified', via: candidate.via }
    reason = 'not_confirmed'
  }
  return { url: null, reason }
}
