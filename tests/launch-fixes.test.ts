import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PROJECT_ROOT } from './helpers'
import { PLANS, type PlanId } from '@/lib/plans'
import { MAIL_INTEGRATIONS_ENABLED } from '@/lib/featureFlags'
import * as features from '@/lib/features'
import OutreachTab from '@/components/outreach/OutreachTab'
import TestmejlPage from '@/app/testmejl/page'
import { fetchBillingStatus, EMPTY_BILLING } from '@/lib/billing/types'
import GlobalError from '@/app/global-error'

// Regressionstester inför lansering: avstängda e-postfunktioner, testinkorgen och statushämtningen.

test('e-postintegrationerna är avstängda: ingen plan kan skicka eller följa upp, och flaggan är densamma överallt', () => {
  assert.equal(MAIL_INTEGRATIONS_ENABLED, false)
  assert.equal(features.MAIL_INTEGRATIONS_ENABLED, false)
  for (const plan of Object.values(PLANS)) {
    assert.equal(plan.canSendEmail, false, plan.id)
    assert.equal(plan.canAutoFollowUp, false, plan.id)
  }
})

test('utskicksfliken visar bara sparade leads och statistik – inga Gmail/Outlook, utskick, sekvenser eller logg', () => {
  for (const planId of Object.keys(PLANS) as PlanId[]) {
    const quota = { planId, creditsUsed: 0, creditsLimit: 0, leadSearchesUsed: 0, leadSearchesLimit: 0 }
    const html = renderToStaticMarkup(createElement(OutreachTab, { quota, result: null, prospectName: '', prospectEmail: '' }))
    assert.match(html, /Sparade leads/, planId)
    assert.ok(!/Sekvenser|Utskickslogg|>Skicka<|Gmail|Outlook|Koppla/.test(html), `${planId}: avstängd funktion visas`)
  }
})

test('/testmejl finns bara i lokal utveckling (404 i alla byggen, även Production och Preview)', () => {
  const env = process.env as Record<string, string | undefined>
  const saved = { NODE_ENV: env.NODE_ENV, VERCEL: env.VERCEL }
  try {
    for (const [nodeEnv, vercel] of [['production', '1'], ['production', undefined], ['test', undefined], ['development', '1']] as const) {
      env.NODE_ENV = nodeEnv
      if (vercel) env.VERCEL = vercel; else delete env.VERCEL
      assert.throws(() => TestmejlPage(), (e: { digest?: string }) => e?.digest === 'NEXT_NOT_FOUND', `${nodeEnv} VERCEL=${vercel}`)
    }
    env.NODE_ENV = 'development'
    delete env.VERCEL
    assert.ok(TestmejlPage(), 'lokal utveckling visar testinkorgen')
  } finally {
    env.NODE_ENV = saved.NODE_ENV
    if (saved.VERCEL === undefined) delete env.VERCEL; else env.VERCEL = saved.VERCEL
  }
})

test('statushämtningen skiljer på utloggad och tillfälligt fel', async () => {
  const original = globalThis.fetch
  const respond = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  try {
    globalThis.fetch = respond(200, { available: { pro: true, pro_max: true }, subscription: null }) as typeof fetch
    assert.equal((await fetchBillingStatus()).unavailable, undefined, 'utloggad: 200 utan abonnemang')
    globalThis.fetch = respond(503, { unavailable: true }) as typeof fetch
    assert.deepEqual(await fetchBillingStatus(), { ...EMPTY_BILLING, unavailable: true })
    globalThis.fetch = (async () => { throw new TypeError('nätverk') }) as typeof fetch
    assert.equal((await fetchBillingStatus()).unavailable, true, 'nätverksfel')
    globalThis.fetch = respond(429, {}) as typeof fetch
    assert.deepEqual(await fetchBillingStatus(), EMPTY_BILLING)
  } finally {
    globalThis.fetch = original
  }
  // Abonnemangssidan: fel visas med Försök igen och tolkas inte som utloggad
  const page = readFileSync(path.join(PROJECT_ROOT, 'app/abonnemang/page.tsx'), 'utf8')
  assert.match(page, /setLoggedIn\(status\.unavailable \? null : Boolean\(status\.subscription\)\)/)
  assert.match(page, /billing\.unavailable \? \(/)
  assert.match(page, /tillfälligt fel[\s\S]{0,400}Försök igen/)
})

test('global-error: svensk felsida med Försök igen och Till startsidan, tillgänglig, utan tekniska detaljer', async () => {
  let resets = 0
  const error = Object.assign(new Error('relation "users" does not exist sk_live_hemlig anna@example.se'), { digest: 'abc123digest' })
  const html = renderToStaticMarkup(createElement(GlobalError, { error, reset: () => { resets++ } }))
  assert.match(html, /<html lang="sv">/)
  assert.match(html, /role="alert"/)
  assert.match(html, /aria-labelledby="global-error-title"/)
  assert.match(html, /<h1 id="global-error-title"[^>]*tabindex="-1"[^>]*>\s*Något gick fel/)
  assert.match(html, /<button type="button"[^>]*>Försök igen<\/button>/)
  assert.match(html, /<a href="\/"[^>]*>Till startsidan<\/a>/)
  assert.match(html, /focus-visible:ring-2/)
  for (const leak of ['relation', 'users', 'sk_live_', 'anna@example.se', 'abc123digest', 'Error']) assert.ok(!html.includes(leak), leak)
  assert.equal(resets, 0)
  const src = readFileSync(path.join(PROJECT_ROOT, 'app/global-error.tsx'), 'utf8')
  assert.match(src, /^'use client'/, 'klientkomponent (krav i Next.js)')
  assert.match(src, /onClick=\{\(\) => reset\(\)\}/)
  assert.ok(!/error\.(message|stack|digest)|\{error\}/.test(src), 'felets innehåll visas aldrig')
})
