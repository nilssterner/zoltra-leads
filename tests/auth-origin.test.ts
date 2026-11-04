import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './helpers'
import type * as Auth from '@/lib/auth'

// Better Auth avvisar kontoanrop från origins som inte är betrodda ("Invalid origin"). Både zoltraleads.se och
// www.zoltraleads.se ska godkännas, med exakta origins: inga jokertecken, andra domäner och subdomäner avvisas.

test('zoltraleads.se och www.zoltraleads.se är betrodda origins; andra domäner avvisas', async () => {
  const { auth, TRUSTED_ORIGINS } = load<typeof Auth>('@/lib/auth')
  assert.deepEqual(TRUSTED_ORIGINS, ['https://zoltraleads.se', 'https://www.zoltraleads.se'])
  assert.ok(TRUSTED_ORIGINS.every(o => !o.includes('*')), 'inga jokertecken')

  const ctx = await auth.$context
  for (const origin of ['https://zoltraleads.se', 'https://www.zoltraleads.se', 'http://localhost:3000']) {
    assert.ok(ctx.isTrustedOrigin(origin), origin)
  }
  for (const origin of ['https://evil.example', 'https://app.zoltraleads.se', 'http://www.zoltraleads.se', 'https://www.zoltraleads.se.evil.example', 'https://zoltraleads.se.evil.example']) {
    assert.ok(!ctx.isTrustedOrigin(origin), origin)
  }
  assert.equal(ctx.baseURL.replace(/\/api\/auth$/, ''), process.env.BETTER_AUTH_URL, 'kanonisk adress oförändrad')
  const advanced: Record<string, unknown> = ctx.options.advanced ?? {}
  assert.equal(advanced.disableOriginCheck, undefined, 'origin-kontrollen är inte avstängd')
  assert.equal(advanced.disableCSRFCheck, undefined, 'CSRF-kontrollen är inte avstängd')
})
