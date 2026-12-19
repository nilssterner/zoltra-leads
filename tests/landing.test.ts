import { fetchCalls, resetFetchCalls } from './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { PROJECT_ROOT } from './helpers'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Hero from '@/components/Hero'
import Benefits from '@/components/Benefits'
import HowItWorks from '@/components/HowItWorks'
import Trust from '@/components/Trust'
import Pricing from '@/components/Pricing'
import Footer from '@/components/Footer'
import Faq from '@/components/Faq'

// Startsidan: rubriker, knappar, statisk förhandsvisning, fördelar och språk.

const html = (c: () => JSX.Element) => renderToStaticMarkup(createElement(c))
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')

test('hero: ny rubrik och underrubrik, en huvudknapp och en sekundärknapp utan pilar', () => {
  resetFetchCalls()
  const markup = html(Hero)
  const t = text(markup)
  assert.match(t, /Hitta rätt kunder\. Skapa bättre första kontakter\./)
  assert.match(t, /Zoltra hjälper dig att hitta relevanta företag, förstå deras behov och skriva personliga säljmejl\. Allt på ett ställe\./)

  const ctas = markup.match(/<a [^>]*href="#(app|demo)"[^>]*>[^<]*<\/a>/g) ?? []
  assert.deepEqual(ctas.map(a => text(a).trim()), ['Hitta mina första leads', 'Se exempel'])
  assert.ok(!/Kom igång|Beta|→|↗|2 minuter/.test(t))
  assert.equal(fetchCalls.length, 0)
})

test('förhandsvisning: verkliga komponenter med tydligt märkt exempeldata, utan knappar eller anrop', () => {
  const markup = html(Hero)
  const t = text(markup)
  assert.match(markup, /<figure id="demo"/)
  assert.match(t, /Exempel med påhittade företag/)
  assert.match(t, /Bästa matchningen/)
  assert.match(t, /AI-bedömning: Kafé med lunchservering/)
  assert.match(t, /Förslag 2: Personlig och relevant .*Ämne: Kaffe till era lunchgäster/)
  // Demomejlet följer samma faktaregler som AI:n: inga påståenden om att avsändaren sett eller kontrollerat något
  assert.ok(!/Jag såg|Vi såg|jag har sett|jag läste|jag besökte|Jag märkte/i.test(t), 'demomejlet påstår inget overifierat')
  assert.ok(!markup.includes('<button'), 'förhandsvisningen ska inte ha klickbara knappar')
  assert.ok(!markup.includes('mailto:') && !/href="https?:/.test(markup), 'inga länkar till påhittade företag')
})

test('tre konkreta fördelar', () => {
  const t = text(html(Benefits))
  for (const title of ['Hitta relevanta företag', 'Skapa personliga säljmejl', 'Håll ordning på dina affärsmöjligheter']) {
    assert.match(t, new RegExp(title))
  }
  assert.match(t, /Få tre olika mejlförslag och välj själv ton, språk och längd\./)
})

test('startsidans texter: konsekvent språk utan klyschor, falska siffror eller ofärdiga funktioner som aktiva', () => {
  const t = [Hero, Benefits, HowItWorks, Trust, Pricing, Faq, Footer].map(c => text(html(c))).join(' ')
  assert.ok(!/outreach|B2B-leads|AI-rankning|[Kk]vot|recension|kunder har|\d+ ?%(?! moms)|2 minuter|på sekunder/.test(t))
  assert.ok(!/ – | — /.test(t), 'inga tankstreck som avdelare')
  assert.ok(!/\bmail\b|mailförslag|säljmail/i.test(t), 'mejl, inte mail')
  assert.match(t, /Free 0 kr/)
  assert.match(t, /Pro 899 kr/)
  assert.match(t, /Premium 1 499 kr/)
  assert.match(t, /Betalplanerna går inte att köpa ännu/)
  assert.match(t, /SCB:s företagsregister/)
  assert.ok(!/relevansbedömning/.test(t), 'SCB-sökningen gör ingen AI-bedömning')
})

test('vercel.json schemalägger bara Stripe-avstämningen och SCB-omkontrollen (mejlintegrationerna är avstängda)', () => {
  const { crons } = JSON.parse(readFileSync(path.join(PROJECT_ROOT, 'vercel.json'), 'utf8')) as { crons: { path: string; schedule: string }[] }
  assert.deepEqual(crons.map(c => c.path), ['/api/cron/billing-sync', '/api/cron/scb-recheck'])
  // En gång per dygn (Hobby), efter SCB:s nattliga stängning 04:00–04:30 svensk tid (02:00–03:30 UTC)
  assert.equal(crons[1].schedule, '15 4 * * *')
})

test('FAQ: kort, tangentbordsnåbar och med samma siffror som prisplanerna och kreditsystemet', () => {
  const markup = html(Faq)
  const t = text(markup)
  assert.equal((markup.match(/<details/g) ?? []).length, 6)
  assert.match(t, /Free är gratis och ger 30 krediter en gång\. Pro kostar 899 kr\/mån och Premium 1 499 kr\/mån exklusive moms, det vill säga 1 123,75 kr respektive 1 873,75 kr inklusive 25 % moms\./)
  assert.match(t, /En leadsökning kostar 10 krediter och tre mejlförslag kostar 1 kredit/)
  assert.match(t, /Free ger högst 2 leadsökningar\. Pro ger 1 300 krediter och högst 100 sökningar per månad, Premium 3 000 krediter och högst 200 sökningar/)
  assert.match(t, /Utskick direkt från Zoltra finns inte i dag/)
})

test('sidfot: kontaktuppgifter och juridiska länkar, inga motsägelser om betalplaner', () => {
  const markup = html(Footer)
  const t = text(markup)
  assert.match(t, /Org\.nr 969804-6092/)
  assert.match(t, /Momsreg\.nr SE969804609201/)
  assert.match(t, /Siguldagatan, 521 40 Falköping, Sverige/)
  assert.match(t, /nils@zoltra\.se/)
  for (const href of ['/integritet', '/villkor', '/abonnemangsvillkor', '/cookies', '/kontakt']) assert.ok(markup.includes(`href="${href}"`), href)
  assert.ok(!/lanseras snart|bindningstid|planeras/.test(t))
})

test('abonnemangssidan beskriver planbyten som Stripe-portalen hanterar dem', () => {
  const src = readFileSync(path.join(PROJECT_ROOT, 'app/abonnemang/page.tsx'), 'utf8')
  assert.match(src, /Byte till Premium gäller när den proportionerade mellanskillnaden för resten av perioden har betalats, vilket sker direkt/)
  assert.match(src, /Byte till Pro börjar gälla vid nästa faktureringsperiod\. Premiums förmåner gäller till periodens slut, och ingen mellanskillnad krediteras/)
  assert.match(src, /Planbyte är inte möjligt medan introduktionsrabatten gäller\. När rabattperioden är slut kan du byta plan som vanligt/)
  // Under rabatten: inga bytesknappar, bara betalningsmetod och uppsägning (spärren gäller på servern)
  assert.match(src, /hasSubscription && introLocked \?/)
  assert.match(src, /'Ändra betalningsmetod'/)
  // Lås från servern (Stripe), inte från databasens rabattdatum, och information om återupptagning via supporten
  assert.match(src, /const introLocked = Boolean\(sub\?\.planChangeLocked\)/)
  assert.ok(!/introLocked = Boolean\(sub\?\.introEndsAt\)/.test(src))
  assert.match(src, /återuppta ett uppsagt abonnemang under rabattperioden behöver du kontakta supporten på nils@zoltra\.se/)
  assert.ok(!/nya planens gränser direkt|krediteras på nästa faktura/.test(src), 'gammal text om omedelbar nedgradering borttagen')
})
