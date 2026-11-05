import { lookup } from 'dns/promises'
import { isIP } from 'net'

// Hämtning av externa webbsidor (t.ex. företags webbplatser) utan att servern kan lockas till interna adresser:
// bara http/https på standardportar, värdnamnet måste peka på publika IP-adresser, varje omdirigering kontrolleras
// och svaret begränsas i storlek och tid.

const MAX_REDIRECTS = 3
const MAX_BYTES = 1_000_000

type Resolver = (hostname: string) => Promise<string[]>
let resolve: Resolver = async hostname => (await lookup(hostname, { all: true })).map(a => a.address)

/** Endast för tester: ersätt DNS-uppslag (inga nätverksanrop i testerna). */
export function setResolverForTests(resolver: Resolver) { resolve = resolver }

export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224
  }
  const v6 = ip.toLowerCase()
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80') || v6.startsWith('ff')
}

/**
 * Finns värdnamnet i DNS med publika adresser? Avbryts efter timeoutMs. Används för att hoppa över gissade
 * domäner som inte finns, innan robots.txt och sidor hämtas.
 */
export async function hostResolves(hostname: string, timeoutMs = 2000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<string[]>((_, reject) => { timer = setTimeout(() => reject(new Error('DNS-tidsgräns')), timeoutMs) })
    const addresses = await Promise.race([resolve(hostname), timeout])
    return addresses.length > 0 && !addresses.some(isPrivateAddress)
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

async function assertPublicUrl(raw: string): Promise<URL> {
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Otillåtet protokoll')
  if (url.username || url.password) throw new Error('Inloggningsuppgifter i adressen')
  if (url.port && url.port !== '80' && url.port !== '443') throw new Error('Otillåten port')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) throw new Error('Intern adress')
  const addresses = isIP(host) ? [host] : await resolve(host)
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error('Intern adress')
  return url
}

/** Hämtar en publik webbsida som text (högst 1 MB). Returnerar null vid fel eller otillåten adress. */
export async function fetchPublicPage(raw: string, timeoutMs = 5000): Promise<{ url: string; text: string } | null> {
  const signal = AbortSignal.timeout(timeoutMs)
  try {
    let url = await assertPublicUrl(raw)
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const res = await fetch(url, { signal, redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ZoltraBot/1.0)' } })
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get('location')
        if (!next) return null
        url = await assertPublicUrl(new URL(next, url).toString())
        continue
      }
      if (!res.ok) return null
      const reader = res.body?.getReader()
      if (!reader) return { url: url.toString(), text: '' }
      const chunks: Uint8Array[] = []
      let size = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_BYTES) { await reader.cancel(); break }
        chunks.push(value)
      }
      return { url: url.toString(), text: Buffer.concat(chunks).toString('utf8') }
    }
    return null
  } catch {
    return null
  }
}
