import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Pricing from '@/components/Pricing'
import QuotaBar from '@/components/QuotaBar'
import { PLANS } from '@/lib/plans'
import { priceInclVat, vatAmount, formatSek } from '@/lib/pricing'
import CheckoutPanel from '@/components/CheckoutPanel'

// Prisvisningen: tre planer, rätt priser och inga löften om funktioner som inte finns.

const text = renderToStaticMarkup(createElement(Pricing))
  .replace(/<[^>]+>/g, ' ')
  .replace(/[\s  ]+/g, ' ')

test('visar exakt Free 0 kr, Pro 899 kr/mån och Premium 1 499 kr/mån exkl. moms', () => {
  assert.match(text, /Free 0 kr/)
  assert.match(text, /Pro 899 kr \/mån exkl\. moms 1 123,75 kr\/mån inkl\. moms/)
  assert.match(text, /Premium 1 499 kr \/mån exkl\. moms 1 873,75 kr\/mån inkl\. moms/)
  assert.match(text, /Priserna är exklusive 25 % moms\. Betalplanerna säljs endast till svenska företag/)
  assert.match(text, /förnyas varje månad/)
  assert.ok(!/Pro Max|\bStart\b|395|995|2 495/.test(text), 'gamla planer eller priser visas')
})

test('lovar inte utskick, uppföljning eller betalning som inte fungerar', () => {
  assert.ok(!/utskick|uppföljning|skicka mail|gäller från idag|notifierad/i.test(text))
  assert.match(text, /Betalplanerna går inte att köpa ännu/)
  const markup = renderToStaticMarkup(createElement(Pricing))
  assert.ok(!markup.includes('<button'), 'inga inaktiva köpknappar')
  assert.equal((text.match(/Går inte att teckna ännu/g) ?? []).length, 2)
  assert.ok(!/bindningstid|Avsluta när du vill|Kommer snart/i.test(text))
})

test('krediter och sökgränser på priskorten stämmer med serverns konfiguration', () => {
  const sv = (n: number) => n.toLocaleString('sv-SE').replace(/[\u00a0\u202f]/g, ' ')
  assert.match(text, /Free 0 kr .*Krediter 30 Max leadsökningar 2/)
  assert.match(text, new RegExp(`Krediter ${sv(PLANS.pro.limits.credits)} Max leadsökningar ${PLANS.pro.limits.leadSearches}`))
  assert.match(text, new RegExp(`Krediter ${sv(PLANS.pro_max.limits.credits)} Max leadsökningar ${PLANS.pro_max.limits.leadSearches}`))
  assert.deepEqual([PLANS.free, PLANS.pro, PLANS.pro_max].map(p => [p.limits.credits, p.limits.leadSearches]), [[30, 2], [1300, 100], [3000, 200]])
  assert.match(text, /En leadsökning = 10 krediter/)
  assert.match(text, /3 personliga mejlförslag = 1 kredit/)
  assert.match(text, /Kopiera, redigera och spara gratis/)
  assert.match(text, /Personlig licens för en användare/)
})

test('betalplanerna och ofärdiga funktioner är avstängda i konfigurationen', () => {
  assert.equal(PLANS.free.enabled, true)
  for (const plan of Object.values(PLANS)) {
    if (plan.id !== 'free') assert.equal(plan.enabled, false, plan.name)
    // Utskick och uppföljning är kommande; pipeline och statistik är färdiga för alla planer
    assert.equal(plan.canSendEmail || plan.canAutoFollowUp, false, plan.name)
    assert.equal(plan.canViewPipeline && plan.canViewStats, true, plan.name)
  }
})

// ─── Kreditvisningen ───────────────────────────────────────────────────────

const quotaText = (quota: Parameters<typeof QuotaBar>[0]['quota']) =>
  renderToStaticMarkup(createElement(QuotaBar, { quota })).replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0\u202f]+/g, ' ')

test('kreditrutan visar kvarvarande krediter, förbrukning, sökgräns och kostnader', () => {
  const t = quotaText({ planId: 'free', creditsUsed: 12, creditsLimit: 30, leadSearchesUsed: 1, leadSearchesLimit: 2 })
  assert.match(t, /Krediter Free, engångskrediter/)
  assert.match(t, /Krediter 18 kvar .*12 av 30 krediter använda/)
  assert.match(t, /Leadsökningar 1 kvar .*1 av 2 sökningar använda/)
  assert.match(t, /En leadsökning kostar 10 krediter\. Tre mejlförslag kostar 1 kredit\./)
  assert.ok(!/Uppgradera/.test(t))
})

test('kreditrutan förklarar när krediter eller sökningar tar slut', () => {
  assert.match(quotaText({ planId: 'free', creditsUsed: 30, creditsLimit: 30, leadSearchesUsed: 2, leadSearchesLimit: 2 }),
    /Dina krediter är slut\. Free-planens krediter är engångskrediter och fylls inte på\./)
  assert.match(quotaText({ planId: 'free', creditsUsed: 20, creditsLimit: 30, leadSearchesUsed: 2, leadSearchesLimit: 2 }),
    /Du har inga leadsökningar kvar\. Du kan fortfarande skapa mejlförslag med dina krediter\./)
  assert.match(quotaText({ planId: 'pro', creditsUsed: 1300, creditsLimit: 1300, leadSearchesUsed: 10, leadSearchesLimit: 100 }),
    /Nya krediter kommer när nästa betalda period börjar/)
  assert.match(quotaText({ planId: 'free', creditsUsed: 0, creditsLimit: 0, leadSearchesUsed: 0, leadSearchesLimit: 2 }),
    /Gratiskrediterna har redan använts för den här e-postadressen/)
})

test('gemensam prisdefinition: priser exklusive moms, 25 % svensk moms läggs på en gång', () => {
  assert.deepEqual([priceInclVat(899), vatAmount(899)], [1123.75, 224.75])
  assert.deepEqual([priceInclVat(1499), vatAmount(1499)], [1873.75, 374.75])
  assert.equal(899 + vatAmount(899), priceInclVat(899))
  assert.equal(formatSek(1123.75).replace(/[\u00a0\u202f]/g, ' '), '1 123,75')
  assert.deepEqual([PLANS.pro.price, PLANS.pro_max.price], [899, 1499])
})

test('köprutan visar totalpris, moms, månadsvis förnyelse och när abonnemanget börjar gälla', () => {
  for (const [planId, total, excl, vat, credits] of [['pro', '1 123,75', '899', '224,75', '1 300'], ['pro_max', '1 873,75', '1 499', '374,75', '3 000']] as const) {
    const t = renderToStaticMarkup(createElement(CheckoutPanel, { planId, onClose: () => {} })).replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0\u202f]+/g, ' ')
    assert.match(t, new RegExp(`Pris exkl\\. moms ${excl} kr/mån Moms 25 % ${vat} kr/mån Att betala per månad ${total} kr`))
    assert.match(t, new RegExp(`${credits} krediter blir tillgängliga när betalningen är bekräftad`))
    assert.match(t, /förnyas automatiskt varje månad tills du säger upp det/)
    assert.match(t, new RegExp(`Gå till betalning – ${total} kr/mån inkl\\. moms`))
    assert.match(t, /abonnemangsvillkoren/)
    assert.match(t, /svenskt företag/)
    assert.ok(!/1 404,69|2 342,19/.test(t), 'momsen läggs inte på två gånger')
  }
})
