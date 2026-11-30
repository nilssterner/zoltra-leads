import { fetchPublicPage, hostResolves } from '@/lib/safeFetch'
import { bestEmail, emailRole } from '@/lib/leads/emailRole'

// Kontaktuppgifter från företagets EGEN webbplats (gratis, inga betaltjänster). Inget gissas:
// - e-post bara från mailto-länkar eller adresser på webbplatsens egen domän,
// - telefon bara från tel:-länkar på sidan,
// - webbplats för SCB-företag från domänen i den e-post som är registrerad hos SCB, eller från företagsnamnet.
//   Sidan måste styrka företaget (organisationsnummer, eller namn + en uppgift ur SCB:s register) så att
//   företag med liknande namn inte blandas ihop.

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
const BLOCKED_EMAIL_DOMAINS = ['sentry.io', 'wixpress.com', 'example.com', 'godaddy.com', 'schema.org', 'w3.org', 'cloudflare.com', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp']
const isBlocked = (email: string) => BLOCKED_EMAIL_DOMAINS.some(d => email.toLowerCase().includes(d))

// E-posttjänster där domänen inte är företagets webbplats
const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.se', 'outlook.com', 'outlook.se', 'live.com', 'live.se', 'msn.com',
  'icloud.com', 'me.com', 'yahoo.com', 'yahoo.se', 'telia.com', 'telia.se', 'bredband.net', 'bahnhof.se', 'comhem.se',
  'tele2.se', 'spray.se', 'passagen.se', 'glocalnet.net', 'home.se', 'mail.com', 'gmx.com', 'gmx.se', 'proton.me', 'protonmail.com',
])

/** Alla e-postadresser som faktiskt står på sidan: mailto-länkar först, sedan adresser på webbplatsens egen domän. */
export function extractEmails(html: string, pageUrl: string): string[] {
  const mailtos = Array.from(html.matchAll(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi), m => m[1])
  const siteDomain = new URL(pageUrl).hostname.replace(/^www\./, '').toLowerCase()
  const onSite = (html.match(EMAIL_REGEX) ?? []).filter(m => {
    const domain = m.split('@')[1].toLowerCase()
    return domain === siteDomain || domain.endsWith(`.${siteDomain}`) || siteDomain.endsWith(`.${domain}`)
  })
  const seen = new Set<string>()
  return [...mailtos, ...onSite].filter(m => {
    const key = m.toLowerCase()
    if (isBlocked(m) || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Bästa e-postadressen på sidan: allmän kontaktadress före övriga och funktionsadresser (se emailRole). */
export function extractEmail(html: string, pageUrl: string): string | null {
  return bestEmail(extractEmails(html, pageUrl))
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
// Länkar till en kontaktsida: i sökvägen ("/kontakt", "/contact", "/kontakta-oss") eller i länktexten ("Kontakta oss")
const CONTACT_WORD = /kontakt|contact/i

/**
 * Interna kontaktlänkar i startsidans HTML, i den ordning de står: bara http(s) på samma värd som startsidan, utan
 * inloggningsuppgifter i adressen. Länkar till andra domäner, mailto/tel/javascript och ankare på samma sida tas inte med.
 */
export function contactLinks(html: string, pageUrl: string): string[] {
  const home = new URL(pageUrl)
  const out: string[] = []
  for (const m of Array.from(html.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi))) {
    const href = m[1].trim()
    const text = m[2].replace(/<[^>]+>/g, ' ')
    let url: URL
    try { url = new URL(href, home) } catch { continue }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.hostname !== home.hostname) continue
    if (!CONTACT_WORD.test(decodeURIComponentSafe(url.pathname)) && !CONTACT_WORD.test(text)) continue
    url.hash = ''
    if (url.pathname === home.pathname && url.search === home.search) continue
    if (!out.includes(url.toString())) out.push(url.toString())
  }
  return out
}
function decodeURIComponentSafe(s: string) { try { return decodeURIComponent(s) } catch { return s } }

const SMALL_WORDS = new Set(['i', 'pa', 'av', 'och', 'the', 'and'])

/** Namnets kärna: utan bolagsform, ortsangivelse ("… i Jönköping"), orten och småord. */
function coreNameWords(name: string, place?: string | null): string[] {
  const words = normalizeName(name).split(' ').filter(Boolean)
  const placeWords = normalizeName(place ?? '').split(' ').filter(w => w.length >= 4)
  const lastI = words.lastIndexOf('i')
  return (lastI > 0 && lastI >= words.length - 2 ? words.slice(0, lastI) : words)
    .filter(w => !SMALL_WORDS.has(w) && !placeWords.some(p => w === p || w.startsWith(p)))
}

/**
 * Står det särskiljande namnet på sidan? Hela namnet eller dess kärna ("Konditori Napoleon" för
 * "Konditori Napoleon i Jönköping AB"), och kärnan måste innehålla ett särskiljande ord. Enstaka ord räcker inte.
 */
export function pageHasCompanyName(html: string, name: string, place?: string | null): boolean {
  if (!distinctiveTokens(name, place).length) return false
  const page = ` ${normalizeName(pageText(html))} `
  return [normalizeName(name), coreNameWords(name, place).join(' ')].some(n => n.length >= 4 && page.includes(` ${n} `))
}
const MAX_NAME_CANDIDATES = 4

/**
 * Högst fyra möjliga .se-domäner från företagsnamnet, mest specifik först: hela namnet, namnet utan ortsangivelse
 * ("… i Jönköping"), orten och småord (även med bindestreck), och bara de särskiljande orden.
 * Exempel: "Konditori Napoleon i Jönköping AB" → konditorinapoleonijonkoping.se, konditorinapoleon.se,
 * konditori-napoleon.se, napoleon.se. Inga kandidater för namn utan särskiljande ord (t.ex. bara en ort eller "Bageri AB").
 * En kandidat är bara en gissning – sidan måste alltid styrka företaget (se verifiedWebsite).
 */
export function websitesFromName(name: string, place?: string | null): string[] {
  const tokens = distinctiveTokens(name, place)
  if (!tokens.length) return []
  const words = normalizeName(name).split(' ').filter(Boolean)
  const core = coreNameWords(name, place)
  const labels = [words.join(''), core.join(''), core.join('-'), tokens.join('')]
  const valid = labels.filter((label, i) => label.length >= (i === 3 ? 5 : 4) && label.length <= 40)
  return Array.from(new Set(valid.map(label => `https://${label}.se/`))).slice(0, MAX_NAME_CANDIDATES)
}

/** Uppgifter ur SCB:s register som en namnbaserad webbplats kan styrkas med (utöver organisationsnumret). */
export interface ScbAttributes { street?: string | null; postNr?: string | null; postOrt?: string | null; phone?: string | null }

const digitsOnly = (s: string) => s.replace(/(\d)[\s\-().]+(?=\d)/g, '$1')
const swedishDigits = (s: string) => s.replace(/\D/g, '').replace(/^(0046|46)(?=[1-9]\d{6,})/, '0')

/**
 * Vilken oberoende SCB-uppgift sidan visar: gatuadress med nummer, postnummer + ort, eller telefonnummer.
 * Null om ingen stämmer. Används bara tillsammans med en namnmatchning.
 */
export function scbAttributeMatch(html: string, attrs: ScbAttributes | undefined): 'address' | 'postal' | 'phone' | null {
  if (!attrs) return null
  const raw = pageText(html)
  const text = ` ${normalizeName(raw)} `
  const street = normalizeName(attrs.street ?? '')
  if (/[a-z]{4,}/.test(street) && /\d/.test(street) && text.includes(` ${street} `)) return 'address'
  const postNr = (attrs.postNr ?? '').replace(/\D/g, '')
  const ort = normalizeName(attrs.postOrt ?? '')
  if (postNr.length === 5 && ort.length >= 3 && new RegExp(` ${postNr.slice(0, 3)} ?${postNr.slice(3)} ${ort} `).test(text)) return 'postal'
  const phone = swedishDigits(attrs.phone ?? '')
  if (phone.length >= 8) {
    const pageNumbers = digitsOnly(raw.replace(/\+46\s*\(?0?\)?\s*/g, '0')).match(/\d{8,}/g) ?? []
    if (pageNumbers.some(n => swedishDigits(n) === phone)) return 'phone'
  }
  return null
}

/**
 * Orsakskoder när ingen webbplats godtas: no_company_email = ingen kandidat (ingen företagsdomän hos SCB och för
 * allmänt namn), no_domain = de gissade domänerna finns inte, not_reachable = domänen svarar inte eller robots.txt
 * förbjuder, not_confirmed = sidan kunde inte knytas till företaget.
 */
export type SiteResult =
  | { url: string; html: string; confidence: 'verified'; via: 'email' | 'name'; evidence: 'orgnr' | 'name' | 'name+address' | 'name+postal' | 'name+phone' }
  | { url: null; reason: 'no_company_email' | 'no_domain' | 'not_reachable' | 'not_confirmed' }

// Nya kandidater prövas inte efter så här lång tid (varje hämtning har dessutom egen tidsgräns)
const WEBSITE_DEADLINE_MS = 15_000
// Hård gräns för hela webbplatssteget i kontaktuppslaget (en kandidat kan ta längre tid än WEBSITE_DEADLINE_MS)
const WEBSITE_BUDGET_MS = 20_000

/**
 * Webbplats för ett företag. Kandidat: domänen i e-posten som är registrerad hos SCB, annars högst fyra domäner
 * från företagsnamnet (även med www.). Domäner som inte finns i DNS hoppas över. Bara sidor som robots.txt tillåter
 * hämtas: startsidan och vid behov en kontaktsida (en intern kontaktlänk från startsidan, annars /kontakt eller /kontakta-oss).
 * - Via SCB-e-postdomän: bekräftad om sidan visar organisationsnummer, hela namnet eller ett särskiljande ord ur namnet.
 * - Via namn: bekräftad om sidan visar organisationsnumret, ELLER det särskiljande namnet tillsammans med en oberoende
 *   uppgift ur SCB:s register (gatuadress, postnummer + ort eller telefon). Ort eller allmänna ord räcker aldrig.
 */
export async function verifiedWebsite(email: string | null, name: string, orgNr: string | null | undefined, place?: string | null, attrs?: ScbAttributes): Promise<SiteResult> {
  const fromEmail = websiteFromEmail(email)
  const candidates = fromEmail ? [{ url: fromEmail, via: 'email' as const }] : websitesFromName(name, place).map(url => ({ url, via: 'name' as const }))
  if (!candidates.length) return { url: null, reason: 'no_company_email' }
  const deadline = Date.now() + WEBSITE_DEADLINE_MS
  let reason: 'no_domain' | 'not_reachable' | 'not_confirmed' = 'no_domain'
  for (const candidate of candidates) {
    if (Date.now() > deadline) break
    const host = new URL(candidate.url).hostname
    if (!(await hostResolves(host)) && !(await hostResolves(`www.${host}`))) continue
    if (reason === 'no_domain') reason = 'not_reachable'
    const home = await fetchAllowed(candidate.url) ?? await fetchAllowed(candidate.url.replace('https://', 'https://www.'))
    if (!home) continue
    const pages = [home.text]
    let match = companyMatch(home.text, name, orgNr, place)
    // Kontaktsidan om startsidan inte styrker företaget eller saknar kontaktuppgifter,
    // och också när startsidans bästa e-post inte är en allmän kontaktadress (t.ex. bara faktura@)
    if (match !== 'orgnr' || !extractPhone(home.text) || emailRole(extractEmail(home.text, home.url)) !== 'general') {
      // Högst en kontaktsida och högst två försök: en kontaktlänk från startsidan i första hand, annars de vanliga sökvägarna
      const tries = Array.from(new Set([...contactLinks(home.text, home.url).slice(0, 1), ...CONTACT_PATHS.map(p => new URL(p, home.url).toString())])).slice(0, 2)
      for (const url of tries) {
        const page = await fetchAllowed(url)
        if (!page || new URL(page.url).hostname !== new URL(home.url).hostname) continue
        pages.push(page.text)
        const m = companyMatch(page.text, name, orgNr, place)
        const rank = { orgnr: 3, name: 2, token: 1 }
        if (m && (!match || rank[m] > rank[match])) match = m
        break
      }
    }
    const html = pages.join('\n')
    if (match === 'orgnr') return { url: home.url, html, confidence: 'verified', via: candidate.via, evidence: 'orgnr' }
    if (candidate.via === 'email' && match !== null) return { url: home.url, html, confidence: 'verified', via: 'email', evidence: 'name' }
    // Gissad domän: det särskiljande namnet räcker inte ensamt, en oberoende SCB-uppgift måste också finnas på sidan
    const attribute = pageHasCompanyName(html, name, place) ? scbAttributeMatch(html, attrs) : null
    if (attribute) return { url: home.url, html, confidence: 'verified', via: candidate.via, evidence: `name+${attribute}` }
    reason = 'not_confirmed'
  }
  return { url: null, reason }
}

/**
 * Webbplatssteget inom tidsgränsen. Fel och tidsgräns ger ingen webbplats (inget gissas), aldrig ett misslyckat
 * uppslag – SCB:s uppgifter skickas ändå. failure anger varför (för loggen).
 */
export async function websiteWithinBudget(lookup: () => Promise<SiteResult>, budgetMs = WEBSITE_BUDGET_MS): Promise<SiteResult | { url: null; reason: 'not_reachable'; failure: 'timeout' | 'error' }> {
  // Ingen tid kvar (t.ex. efter ett långsamt SCB-svar): webbplatssteget hoppas över
  if (budgetMs <= 0) return { url: null, reason: 'not_reachable', failure: 'timeout' }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<{ url: null; reason: 'not_reachable'; failure: 'timeout' }>(resolve => {
    timer = setTimeout(() => resolve({ url: null, reason: 'not_reachable', failure: 'timeout' }), budgetMs)
  })
  try {
    return await Promise.race([lookup(), timeout])
  } catch (err) {
    console.error('[zoltra] Webbplatssteget misslyckades:', (err as Error)?.name ?? 'okänt fel')
    return { url: null, reason: 'not_reachable', failure: 'error' }
  } finally {
    clearTimeout(timer)
  }
}
