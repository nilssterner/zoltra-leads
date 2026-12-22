import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scrubMessage, errorCategory, opsLog, logServerError, safeError } from '@/lib/log'

// Strukturerade driftloggar: bara angivna fält, inga personuppgifter, nycklar eller hemligheter.

export function captureOps<T>(fn: () => T): { result: T; lines: Record<string, unknown>[] } {
  const lines: Record<string, unknown>[] = []
  const orig = { info: console.info, warn: console.warn, error: console.error }
  const grab = (...args: unknown[]) => { const s = String(args[0]); if (s.startsWith('{"zoltra"')) lines.push(JSON.parse(s)) }
  console.info = grab; console.warn = grab; console.error = grab
  try { return { result: fn(), lines } } finally { Object.assign(console, orig) }
}

test('scrubMessage tar bort e-post, nycklar, webhookhemligheter, adresser, tokens och nummer', () => {
  const msg = scrubMessage('fel för anna.svensson@example.se med sk_live_abc123 rk_test_XYZ whsec_hemligt postgres://u:p@h/db ' +
    'token eyJhbGciOiJIUzI1NiIsInR5cCI6 tel 070-123 45 67 orgnr 556677-8899')
  for (const bad of ['anna.svensson', 'example.se', 'sk_live_abc', 'rk_test_XYZ', 'whsec_hemligt', 'postgres://', 'u:p@h', 'eyJhbGci', '070-123', '556677']) {
    assert.ok(!msg.includes(bad), bad)
  }
  assert.ok(scrubMessage('x'.repeat(500)).length <= 200)
  const stripe = scrubMessage("No such customer: 'cus_Qx1' (sub_Ab2, pi_3Kc, ch_9z, in_7y, cs_test_a1, sub_sched_1U)")
  assert.ok(!/cus_|sub_|pi_|ch_|in_|cs_/.test(stripe), stripe)
})

test('errorCategory: klassnamn och felkod; SyntaxError utan meddelande; ogiltiga koder utelämnas', () => {
  class PendingLinkError extends Error {}
  assert.deepEqual(errorCategory(new PendingLinkError('Abonnemanget är inte kopplat')), { errorName: 'PendingLinkError', errorMessage: 'Abonnemanget är inte kopplat' })
  const pg = Object.assign(new Error('duplicate key value violates unique constraint "users_email_key"'), { code: '23505' })
  assert.equal(errorCategory(pg).errorCode, '23505')
  assert.equal(errorCategory(new SyntaxError('Unexpected token a in "anna@example.se"')).errorMessage, undefined)
  assert.equal(errorCategory({ code: 'ogiltig kod med mellanslag' }).errorCode, undefined)
  assert.deepEqual(errorCategory(null), { errorName: 'Error' })
  assert.equal(typeof safeError(new Error('x')).message, 'string', 'befintlig safeError oförändrad')
})

test('opsLog och logServerError skriver en JSON-rad med nivå, händelse och fält', () => {
  const { lines } = captureOps(() => {
    opsLog('warn', 'stripe_webhook', { outcome: 'retry_later', eventType: 'invoice.paid', counts: { a: 1 } })
    logServerError('/api/history', Object.assign(new Error('timeout för nils@example.se'), { code: 'ETIMEDOUT' }))
  })
  assert.equal(lines.length, 2)
  assert.deepEqual({ ...lines[0], at: undefined }, { zoltra: 'stripe_webhook', level: 'warn', at: undefined, outcome: 'retry_later', eventType: 'invoice.paid', counts: { a: 1 } })
  assert.equal(lines[1].zoltra, 'server_error')
  assert.equal(lines[1].route, '/api/history')
  assert.equal(lines[1].errorCode, 'ETIMEDOUT')
  assert.ok(!JSON.stringify(lines[1]).includes('nils@example.se'))
})
