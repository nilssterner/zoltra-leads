import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Integritet from '@/app/integritet/page'
import Villkor from '@/app/villkor/page'
import Abonnemangsvillkor from '@/app/abonnemangsvillkor/page'
import Cookies from '@/app/cookies/page'
import Kontakt from '@/app/kontakt/page'
import Footer from '@/components/Footer'
import AuthModal from '@/components/AuthModal'
import Pricing from '@/components/Pricing'

// Juridiska sidor: innehåll som stämmer med koden, inga interna markeringar publikt, länkar och prisvisning.

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/[\s  ]+/g, ' ')
const render = (c: () => JSX.Element) => renderToStaticMarkup(createElement(c))
const PAGES = { Integritet, Villkor, Abonnemangsvillkor, Cookies, Kontakt }

test('alla juridiska sidor renderas utan interna markeringar eller påhittade uppgifter', () => {
  for (const [name, Page] of Object.entries(PAGES)) {
    const t = text(render(Page))
    assert.ok(!/KRÄVER BESLUT|TODO|\[.*?\]/.test(t), name)
    assert.ok(!/beta-version|uppdateras löpande/i.test(t), `${name}: gammal betatext`)
    if (name !== 'Kontakt') assert.match(t, /Utkast\. Texten granskas juridiskt/, `${name}: utkastmarkering`)
  }
  const kontakt = text(render(Kontakt))
  assert.match(kontakt, /Zoltra Handelsbolag Organisationsnummer 969804-6092 Momsregistreringsnummer SE969804609201 Siguldagatan, 521 40 Falköping, Sverige/)
  assert.match(kontakt, /nils@zoltra\.se/)
})

test('varje juridisk sida visar sitt eget uppdateringsdatum', () => {
  const expected = { Integritet: '27 december 2026', Villkor: '27 december 2026', Abonnemangsvillkor: '21 december 2026', Cookies: '1 november 2026', Kontakt: '5 december 2026' }
  for (const [name, Page] of Object.entries(PAGES)) {
    const t = text(render(Page))
    assert.match(t, new RegExp(`Senast uppdaterad ${expected[name as keyof typeof expected]}`), name)
    assert.ok(!/28 oktober 2026/.test(t), `${name}: gammalt gemensamt datum`)
  }
})

test('integritetspolicyn täcker användare, kontaktpersoner, grunder, mottagare, överföring, lagring och rättigheter', () => {
  const t = text(render(Integritet))
  for (const re of [/artikel 6\.1 b/, /berättigat intresse/, /Anthropic/, /SCB:s företagsregister/, /reklamspärr/, /Stripe/, /bokföringslagen/, /tar inte bort uppgifter hos Stripe/, /USA/, /högst dina 50 senaste/,
    /30 dagar/, /Integritetsskyddsmyndigheten/, /IP-adress och konto-id/, /HMAC/, /inte längre kopplat till ditt konto/, /Felloggar/, /Till dig som är kontaktperson/, /rätt att invända/, /dataportabilitet/]) {
    assert.match(t, re)
  }
  assert.ok(!/lagras inte din information på servern|genererar aldrig/.test(t), 'gamla felaktiga påståenden borta')
  // Betalningskontroll, granskningsärenden, auditlogg, leverantörer och kontoradering
  for (const re of [/hämtar Zoltra faktureringslandet från Stripe/, /Landet sparas inte/, /Granskningsärenden:/, /Auditlogg:/,
    /vilken administratör \(användar-id\)/, /om och när aviseringsmejl har skickats/, /Resend:/, /Vercel:/, /Neon:/,
    /Anthropic, Stripe, Vercel, Neon och Resend är amerikanska företag/, /Granskningsärenden och auditloggen raderas i dag inte automatiskt/,
    /I granskningsärendena tas kopplingen till ditt konto bort/, /Siguldagatan, 521 40 Falköping/, /nils@zoltra\.se/]) {
    assert.match(t, re)
  }
  // SCB-uppgifter högst 28 dagar, export utan registeruppgifter och introduktionserbjudandet som historik
  for (const re of [/Uppgifter från SCB:s företagsregister sparas i högst 28 dagar från att de först sparades, även om du sparar\s+samma företag igen/,
    /raderas automatiskt efter 28 dagar/, /återställningshistorik i högst sex timmar/, /Uppgifter som Zoltra har hämtat från SCB:s företagsregister ingår inte i kopian/,
    /Introduktionserbjudande \(upphört\)/, /kontot raderas\s+först när abonnemanget har upphört/]) {
    assert.match(t, re)
  }
  assert.ok(!/raderas automatiskt efter 30 dagar|när du tecknar ett abonnemang med introduktionspris sparas/.test(t), 'inga inaktuella uppgifter')
  assert.ok(!/JURIST/.test(t), 'granskningsmarkeringar syns inte på sidan')
  assert.match(t, /Utkast\. Texten granskas juridiskt/)
})

test('abonnemangsvillkor: endast svenska företag, priser exkl. moms, förnyelse och uppsägning', () => {
  const t = text(render(Abonnemangsvillkor))
  assert.ok(!/går ännu inte att teckna/.test(t), 'betalplanerna beskrivs som tillgängliga')
  assert.match(t, /säljs endast till svenska företag/)
  assert.match(t, /enskilda\s+firmor/)
  assert.match(t, /förnyas och debiteras automatiskt varje månad/)
  assert.match(t, /Uppsägningen gäller från slutet av den period du har betalat för/)
  assert.match(t, /Pro: 899 kr\/mån exklusive moms \(1 123,75 kr inklusive 25 % moms\)/)
  assert.match(t, /Premium: 1 499 kr\/mån exklusive moms \(1 873,75 kr inklusive 25 % moms\)/)
  assert.match(t, /rättigheter du har som konsument enligt tvingande lag/, 'befintliga konsumentabonnemang påverkas inte')
  assert.match(t, /förs inte över till nästa period/)
  // Avtalspart, kontroll av köp, återbetalning och tvist, start
  assert.match(t, /Zoltra Handelsbolag, organisationsnummer 969804-6092, momsregistreringsnummer SE969804609201, Siguldagatan, 521 40 Falköping, Sverige/)
  assert.match(t, /Under kontrollen är betalplanen tillfälligt inte aktiv och Free gäller/)
  assert.match(t, /Vårt mål är att lämna besked inom två arbetsdagar\. Det är inte en garanterad tidsfrist/)
  assert.match(t, /återbetalar manuellt det belopp du har betalat för det, inklusive moms/)
  assert.match(t, /pausas betalplanen och Free gäller medan vi kontrollerar ärendet\. En delvis återbetalning pausar inte betalplanen/)
  assert.match(t, /faktureringslandet saknas eller inte är Sverige\. Under kontrollen är betalplanen tillfälligt inte aktiv och Free gäller/)
  assert.match(t, /behåller det första abonnemanget sina förmåner medan det andra kontrolleras/)
  assert.match(t, /kan inget konto spärras eller meddelas automatiskt\. Ärendet hanteras manuellt/)
  assert.match(t, /Om en betalning för ditt aktuella abonnemang återbetalas helt/)
  assert.match(t, /utan att en annan aktiv betalplan pausas automatiskt/)
  // Introduktionserbjudandet har upphört: inga rabatter för nya abonnemang, inga introduktionspriser eller spärrar
  assert.match(t, /Zoltra erbjuder inga rabatter eller rabattkoder på betalplanerna\. Det tidigare introduktionserbjudandet har upphört och gäller inte för nya abonnemang/)
  assert.ok(!/719,20|1 199,20|28 februari 2027|Under rabattperioden kan du inte byta|kontaktar du oss på nils@zoltra\.se/.test(t), 'inga introduktionspriser, kampanjdatum eller spärrar')
  assert.match(t, /Abonnemanget börjar gälla när betalningen är bekräftad/)
  assert.ok(!/kan sägas upp av oss och återbetalas/.test(t), 'gammal formulering borttagen')
  assert.ok(!/JURIST/.test(t), 'granskningsmarkeringar syns inte på sidan')
  assert.match(t, /Utkast\. Texten granskas juridiskt/)
})

test('användarvillkor: avsedda för företag, SCB som källa, befintliga konsumenters rättigheter kvar', () => {
  const t = text(render(Villkor))
  assert.match(t, /avsett för företag/)
  assert.match(t, /Betalplanerna säljs endast till företag/)
  assert.match(t, /SCB:s företagsregister/)
  assert.match(t, /rättigheter du har som konsument enligt tvingande lag/)
  assert.ok(!/både dig som privatperson|relevansbedömning|Företagsuppgifter i sökresultaten kommer från Google Places/.test(t), 'inga inaktuella påståenden')
  assert.match(t, /Uppgifter från SCB:s företagsregister sparas i Zoltra i högst 28 dagar/)
  assert.match(t, /ingår inte när du laddar ner en kopia av dina uppgifter/)
  assert.ok(!/JURIST/.test(t))
})

test('cookiesidan listar de cookies koden använder och kräver inget samtycke', () => {
  const t = text(render(Cookies))
  assert.match(t, /zoltra\.session_token/)
  assert.match(t, /zoltra\.session_token/)
  assert.ok(!/zoltra_oauth_state/.test(t), 'avstängd Gmail/Outlook-koppling sätter inga cookies')
  assert.match(t, /endast cookies som är nödvändiga/)
})

test('sidfoten länkar till alla juridiska sidor och kontakt', () => {
  const markup = render(Footer)
  for (const href of ['/integritet', '/villkor', '/abonnemangsvillkor', '/cookies', '/kontakt']) {
    assert.ok(markup.includes(`href="${href}"`), href)
  }
})

test('registrering länkar till villkor och integritetspolicy utan förkryssad ruta', () => {
  const markup = renderToStaticMarkup(createElement(AuthModal, { mode: 'register', onClose: () => {}, onSwitchMode: () => {} }))
  assert.match(text(markup), /Genom att skapa ett konto godkänner du våra användarvillkor/)
  assert.ok(markup.includes('href="/villkor"') && markup.includes('href="/integritet"') && markup.includes('href="/cookies"'))
  assert.ok(!/type="checkbox"/.test(markup))
})

test('priskorten visar pris både exklusive och inklusive moms', () => {
  const t = text(render(Pricing))
  assert.match(t, /899 kr \/mån exkl\. moms 1 123,75 kr\/mån inkl\. moms/)
  assert.match(t, /1 499 kr \/mån exkl\. moms 1 873,75 kr\/mån inkl\. moms/)
  assert.ok(!/1 404,69|2 342,19/.test(t), 'momsen läggs inte på två gånger')
})

test('juridiska versioner: ändrad villkorstext kräver höjd version i lib/legal.ts', () => {
  const { createHash } = require('crypto') as typeof import('crypto')
  const { readFileSync } = require('fs') as typeof import('fs')
  const { LEGAL_VERSIONS } = require('@/lib/legal') as typeof import('@/lib/legal')
  const { PROJECT_ROOT } = require('./helpers') as typeof import('./helpers')
  const hash = (file: string) => createHash('sha256').update(readFileSync(`${PROJECT_ROOT}/${file}`)).digest('hex').slice(0, 16)
  // Ändras en sida: höj versionen (användarna har godkänt en viss version, terms_acceptances) och uppdatera hashen här
  const recorded = {
    villkor: ['app/villkor/page.tsx', '2026-12-27', '48cdd5274fa4a2d9'],
    integritet: ['app/integritet/page.tsx', '2026-12-27', '84977e853260cee2'],
    abonnemangsvillkor: ['app/abonnemangsvillkor/page.tsx', '2026-12-21', 'bd64ba4af0cd1ce2'],
  } as const
  for (const [doc, [file, version, digest]] of Object.entries(recorded)) {
    assert.deepEqual([LEGAL_VERSIONS[doc as keyof typeof LEGAL_VERSIONS], hash(file)], [version, digest],
      `${doc}: texten eller versionen har ändrats – höj LEGAL_VERSIONS.${doc} och uppdatera den registrerade hashen`)
  }
})
