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
  assert.match(kontakt, /Zoltra Handelsbolag Organisationsnummer 969804-6092 Falköping/)
  assert.ok(!/gatan|vägen|Box \d|\d{3} ?\d{2} [A-ZÅÄÖ]/.test(kontakt), 'ingen påhittad postadress')
})

test('integritetspolicyn täcker användare, kontaktpersoner, grunder, mottagare, överföring, lagring och rättigheter', () => {
  const t = text(render(Integritet))
  for (const re of [/artikel 6\.1 b/, /berättigat intresse/, /Anthropic/, /Google Places/, /USA/, /högst dina 50 senaste/,
    /30 dagar/, /Integritetsskyddsmyndigheten/, /IP-adress och konto-id/, /HMAC/, /inte längre kopplat till ditt konto/, /Felloggar/, /Till dig som är kontaktperson/, /rätt att invända/, /dataportabilitet/]) {
    assert.match(t, re)
  }
  assert.ok(!/lagras inte din information på servern|genererar aldrig/.test(t), 'gamla felaktiga påståenden borta')
})

test('abonnemangsvillkor: ärlig tillgänglighet, priser inkl. moms och konsumenträttigheter', () => {
  const t = text(render(Abonnemangsvillkor))
  assert.match(t, /Betalplanerna Pro och Premium går ännu inte att teckna/)
  assert.match(t, /Pro: 899 kr\/mån inklusive moms \(719,20 kr exklusive moms\)/)
  assert.match(t, /Premium: 1 499 kr\/mån inklusive moms \(1 199,20 kr exklusive moms\)/)
  assert.match(t, /14 dagars ångerrätt/)
  assert.match(t, /begränsar dina rättigheter som konsument/)
  assert.match(t, /förs inte över till nästa period/)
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
  assert.match(t, /899 kr \/mån inkl\. moms 719,20 kr\/mån exkl\. moms/)
  assert.match(t, /1 499 kr \/mån inkl\. moms 1 199,20 kr\/mån exkl\. moms/)
  assert.ok(!/1 123,75|1 873,75/.test(t), 'momsen läggs inte på två gånger')
})
