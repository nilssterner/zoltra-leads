import { mockFetch, fetchCalls, resetFetchCalls } from './setup'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { fetchPublicPage, isPrivateAddress } from '@/lib/safeFetch'
import { safeError } from '@/lib/log'
import { clientIp } from '@/lib/rateLimit'

// Säkerhetsdetaljer: externa webbsidor, felloggning och IP-adress för rate limiting.

beforeEach(() => { resetFetchCalls(); mockFetch(null) })

test('webbplatshämtning: bara publika http(s)-adresser, omdirigeringar kontrolleras', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) {
    assert.equal(isPrivateAddress(ip), true, ip)
  }
  assert.equal(isPrivateAddress('93.184.216.34'), false)

  for (const url of ['file:///etc/passwd', 'http://localhost/', 'http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://intern.example/', 'http://user:pw@foretag.example/', 'http://foretag.example:8080/']) {
    assert.equal(await fetchPublicPage(url), null, url)
  }
  assert.equal(fetchCalls.length, 0, 'inga anrop till otillåtna adresser')

  // Omdirigering till intern adress stoppas
  mockFetch(url => url.startsWith('https://foretag.example/') ? new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }) : undefined)
  assert.equal(await fetchPublicPage('https://foretag.example/'), null)
  assert.deepEqual(fetchCalls, ['https://foretag.example/'])

  // Tillåten omdirigering följs; svaret begränsas till 1 MB
  mockFetch(url => url === 'https://foretag.example/' ? new Response(null, { status: 301, headers: { location: '/kontakt' } })
    : url === 'https://foretag.example/kontakt' ? new Response('x'.repeat(2_000_000)) : undefined)
  const page = await fetchPublicPage('https://foretag.example/')
  assert.equal(page?.url, 'https://foretag.example/kontakt')
  assert.ok(page!.text.length <= 1_000_000)
})

test('felloggning: inga utdrag ur tolkad text och inga långa meddelanden', () => {
  let parseError: unknown
  try { JSON.parse('Hej Anna Andersson, här är ditt mejl') } catch (e) { parseError = e }
  assert.equal(JSON.stringify(safeError(parseError)).includes('Anna'), false)
  assert.equal(String(safeError(new Error('x'.repeat(500))).message).length, 200)
})

test('IP för rate limiting: proxyheaders används bara bakom betrodd proxy', () => {
  const req = new NextRequest('http://localhost:3000/api/x', { headers: { 'x-forwarded-for': '6.6.6.6', 'x-real-ip': '7.7.7.7' } })
  assert.equal(clientIp(req), '7.7.7.7') // testmiljön har ZOLTRA_TRUST_PROXY=1
  const saved = process.env.ZOLTRA_TRUST_PROXY
  delete process.env.ZOLTRA_TRUST_PROXY
  try {
    assert.equal(clientIp(req), 'okänd', 'förfalskade headers ignoreras utan betrodd proxy')
  } finally {
    process.env.ZOLTRA_TRUST_PROXY = saved
  }
})
