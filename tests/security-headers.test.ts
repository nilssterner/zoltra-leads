import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import { PROJECT_ROOT } from './helpers'

// next.config.js: säkerhetsheaders för alla miljöer, CSP som Report-Only bara i Vercel Preview.
type Header = { key: string; value: string }
const config = require(path.join(PROJECT_ROOT, 'next.config.js')) as {
  (phase: string): { headers: () => Promise<{ source: string; headers: Header[] }[]> }
  securityHeaders: (env?: Record<string, string | undefined>) => Header[]
  CSP: string
}
const BASE = ['X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy']
const keys = (h: Header[]) => h.map(x => x.key)

test('CSP Report-Only bara i Vercel Preview; befintliga headers i alla miljöer', () => {
  for (const env of [{}, { VERCEL_ENV: 'production' }, { VERCEL_ENV: 'development' }, { VERCEL_ENV: 'preview' }]) {
    const h = config.securityHeaders(env)
    assert.deepEqual(keys(h).slice(0, 4), BASE, JSON.stringify(env))
    assert.equal(h.find(x => x.key === 'X-Frame-Options')!.value, 'DENY')
    assert.equal(h.find(x => x.key === 'X-Content-Type-Options')!.value, 'nosniff')
    const preview = env.VERCEL_ENV === 'preview'
    assert.equal(keys(h).includes('Content-Security-Policy-Report-Only'), preview, JSON.stringify(env))
    assert.ok(!keys(h).includes('Content-Security-Policy'), 'ingen skarp CSP ännu')
  }
})

test('CSP: bara egen domän, inga externa domäner, inget eval, skydd mot inramning och plugins', () => {
  const directives = Object.fromEntries(config.CSP.split(';').map(d => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]))
  assert.deepEqual(directives['default-src'], ["'self'"])
  assert.deepEqual(directives['script-src'], ["'self'", "'unsafe-inline'"])
  assert.deepEqual(directives['connect-src'], ["'self'"])
  assert.deepEqual(directives['img-src'], ["'self'", 'data:'])
  assert.deepEqual(directives['font-src'], ["'self'"])
  assert.deepEqual(directives['object-src'], ["'none'"])
  assert.deepEqual(directives['frame-ancestors'], ["'none'"])
  assert.deepEqual(directives['base-uri'], ["'self'"])
  assert.deepEqual(directives['form-action'], ["'self'"])
  assert.ok(!/https?:|\*|unsafe-eval|wasm-unsafe-eval/.test(config.CSP), 'inga externa domäner, jokertecken eller eval')
})

test('next.config.js använder samma headers för alla sökvägar', async () => {
  const original = process.env.VERCEL_ENV
  try {
    process.env.VERCEL_ENV = 'preview'
    const routes = await config('phase-development-server').headers()
    assert.deepEqual(routes.map(r => r.source), ['/:path*'])
    assert.ok(keys(routes[0].headers).includes('Content-Security-Policy-Report-Only'))
    delete process.env.VERCEL_ENV
    assert.ok(!keys((await config('phase-development-server').headers())[0].headers).includes('Content-Security-Policy-Report-Only'))
  } finally {
    if (original === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = original
  }
})
