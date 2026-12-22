import './setup'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'fs'
import path from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import AuthModal from '@/components/AuthModal'
import AccountModal from '@/components/AccountModal'
import CheckoutPanel from '@/components/CheckoutPanel'
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog'
import LeadForm from '@/components/LeadForm'
import ResultCards from '@/components/ResultCards'
import { tabTarget } from '@/components/useDialogFocus'
import { EXAMPLE_DATA } from '@/lib/exampleData'
import type { GenerateResponse } from '@/lib/types'
import { PROJECT_ROOT } from './helpers'

// Tillgänglighet: etiketter kopplade till fält, dialogsemantik, fokusfälla och kontrast för informationstext.

const noop = () => {}

/** Varje <label for="x"> har ett fält med id="x", och varje textfält har en etikett (kopplad eller omslutande). */
function assertLabelsConnected(markup: string, name: string) {
  const fors = Array.from(markup.matchAll(/<label[^>]*\bfor="([^"]+)"/g), m => m[1])
  const wrapped = Array.from(markup.matchAll(/<label\b(?![^>]*\bfor=)[^>]*>[\s\S]*?<\/label>/g), m => m[0])
  const fields = Array.from(markup.matchAll(/<(?:input|textarea|select)\b[^>]*>/g), m => m[0])
  assert.ok(fields.length > 0, `${name}: fält saknas`)
  for (const id of fors) assert.ok(fields.some(f => f.includes(`id="${id}"`)), `${name}: inget fält för etiketten ${id}`)
  for (const field of fields) {
    const id = field.match(/\bid="([^"]+)"/)?.[1]
    assert.ok((id && fors.includes(id)) || wrapped.some(l => l.includes(field)), `${name}: fält utan etikett: ${field.slice(0, 60)}`)
  }
  for (const ref of Array.from(markup.matchAll(/aria-(?:describedby|labelledby)="([^"]+)"/g), m => m[1])) {
    assert.ok(markup.includes(`id="${ref}"`), `${name}: aria-referensen ${ref} pekar inte på något element`)
  }
}

const leadForm = () => renderToStaticMarkup(createElement(LeadForm, {
  formData: EXAMPLE_DATA, onChange: noop, onSubmit: noop, onClear: noop, onLoadExample: noop, loading: false, error: null,
}))

test('AuthModal: dialogsemantik, namngiven stängknapp och etiketter kopplade till fälten', () => {
  for (const mode of ['login', 'register', 'forgot'] as const) {
    const markup = renderToStaticMarkup(createElement(AuthModal, { mode, onClose: noop, onSwitchMode: noop }))
    assert.match(markup, /role="dialog"/, mode)
    assert.match(markup, /aria-modal="true"/, mode)
    assert.match(markup, /aria-labelledby="auth-title"/, mode)
    assert.match(markup, /<button[^>]*aria-label="Stäng"/, mode)
    assertLabelsConnected(markup, `AuthModal ${mode}`)
  }
})

test('konto- och betalningsdialogen: dialogsemantik, fokuserbar behållare och etiketter', () => {
  const dialogs = {
    AccountModal: renderToStaticMarkup(createElement(AccountModal, { email: 'test@example.se', onClose: noop })),
    CheckoutPanel: renderToStaticMarkup(createElement(CheckoutPanel, { planId: 'pro', onClose: noop })),
  }
  for (const [name, markup] of Object.entries(dialogs)) {
    assert.match(markup, /role="dialog"[^>]*aria-modal="true"[^>]*tabindex="-1"[^>]*aria-labelledby="[^"]+"/, name)
    assertLabelsConnected(markup, name)
  }
  assert.match(dialogs.AccountModal, /<button[^>]*aria-label="Stäng"/)
})

test('fokusfälla: Tabb från sista elementet går till första, Skift+Tabb från första till sista', () => {
  const [a, b, c] = ['a', 'b', 'c']
  assert.equal(tabTarget([a, b, c], c, false, true), a)
  assert.equal(tabTarget([a, b, c], a, true, true), c)
  assert.equal(tabTarget([a, b, c], b, false, true), undefined, 'inne i dialogen sköter webbläsaren Tabb')
  assert.equal(tabTarget([a, b, c], 'utanför', false, false), a, 'fokus utanför dialogen dras tillbaka in')
  assert.equal(tabTarget([a, b, c], 'utanför', true, false), c)
  assert.equal(tabTarget([], null, false, false), null, 'utan fokuserbara element stannar fokus kvar')
})

test('LeadForm: etiketter kopplade till fälten, knappgrupper namngivna och valt alternativ markerat', () => {
  const markup = leadForm()
  assertLabelsConnected(markup, 'LeadForm')
  assert.equal((markup.match(/role="group"/g) ?? []).length, 3, 'ton, längd och språk är namngivna grupper')
  assert.equal((markup.match(/aria-pressed="true"/g) ?? []).length, 3, 'ett valt alternativ per grupp')
})

test('ResultCards: ämnesrad och mejltext i det valda förslaget har kopplade etiketter', () => {
  const result: GenerateResponse = {
    customerAnalysis: '', linkedinMessage: '', followUpEmail: '',
    subjectLines: ['Ämne 1', 'Ämne 2', 'Ämne 3'],
    emails: [1, 2, 3].map(n => ({ title: `Förslag ${n}`, subject: `Ämne ${n}`, body: `Text ${n}` })) as GenerateResponse['emails'],
  }
  const markup = renderToStaticMarkup(createElement(ResultCards, {
    result, onExport: noop, initialSelection: { index: 0, subject: 'Ämne 1', body: 'Text 1' },
  }))
  assert.match(markup, /<label for="draft-0-subject"/)
  assert.match(markup, /id="draft-0-subject"/)
  assert.match(markup, /<label for="draft-0-body"/)
  assert.match(markup, /id="draft-0-body"/)
})

// Komponenter som inte kan renderas fristående (startsidan, återställningssidan) kontrolleras i källkoden
test('startsidan och återställningssidan: varje etikett är kopplad med htmlFor eller omsluter sitt fält', () => {
  for (const file of ['app/page.tsx', 'app/aterstall-losenord/page.tsx', 'components/ResultCards.tsx']) {
    const source = readFileSync(path.join(PROJECT_ROOT, file), 'utf8')
    const labels = Array.from(source.matchAll(/<label\b[^>]*>[\s\S]*?<\/label>/g), m => m[0])
    assert.ok(labels.length > 0, file)
    for (const label of labels) assert.ok(/htmlFor=/.test(label) || /<input\b/.test(label), `${file}: ${label.slice(0, 80)}`)
    for (const id of Array.from(source.matchAll(/htmlFor="([^"]+)"/g), m => m[1])) {
      assert.ok(source.includes(`id="${id}"`), `${file}: fält med id ${id} saknas`)
    }
  }
})

test('kontrast: informationstext och platshållare i aktiva formulär använder inte slate-400 (under 4,5:1 på vitt)', () => {
  const markups = [
    renderToStaticMarkup(createElement(AuthModal, { mode: 'register', onClose: noop, onSwitchMode: noop })),
    renderToStaticMarkup(createElement(AccountModal, { email: 'test@example.se', onClose: noop })),
    leadForm(),
  ]
  for (const markup of markups) assert.ok(!/text-slate-400/.test(markup))
  for (const file of ['app/page.tsx', 'app/aterstall-losenord/page.tsx']) {
    assert.ok(!/placeholder:text-slate-400/.test(readFileSync(path.join(PROJECT_ROOT, file), 'utf8')), file)
  }
})

test('mobil: alla dialoger går att skrolla på små skärmar (innehållet klipps aldrig)', () => {
  const dialogs = {
    AuthModal: renderToStaticMarkup(createElement(AuthModal, { mode: 'register', onClose: noop, onSwitchMode: noop })),
    AccountModal: renderToStaticMarkup(createElement(AccountModal, { email: 'test@example.se', onClose: noop })),
    CheckoutPanel: renderToStaticMarkup(createElement(CheckoutPanel, { planId: 'pro', onClose: noop })),
    ConfirmDeleteDialog: renderToStaticMarkup(createElement(ConfirmDeleteDialog, {
      idPrefix: 'x', title: 'Radera', message: 'Säker?', confirmLabel: 'Radera', busyLabel: 'Raderar…', busy: false, error: null, onConfirm: noop, onCancel: noop,
    })),
  }
  for (const [name, html] of Object.entries(dialogs)) {
    const dialog = html.match(/<(?:div|form)[^>]*role="(?:alert)?dialog"[^>]*>/)?.[0]
    assert.ok(dialog, `${name}: dialog saknas`)
    assert.match(dialog!, /max-h-\[90vh\]/, `${name}: höjden är inte begränsad`)
    assert.match(dialog!, /overflow-y-auto/, `${name}: går inte att skrolla`)
    assert.ok(!/overflow-hidden/.test(dialog!), `${name}: innehåll kan klippas`)
  }
})

test('mobil: knapparna i sidhuvudet är minst 44 px höga och har synlig fokusmarkering', () => {
  const src = readFileSync(path.join(PROJECT_ROOT, 'app/page.tsx'), 'utf8')
  const mobile = src.slice(src.indexOf('<div className="sm:hidden flex items-center gap-1">'), src.indexOf('</header>'))
  const controls = Array.from(mobile.matchAll(/<(?:button|summary)\b[\s\S]*?className="([^"]+)"/g), m => m[1])
  assert.ok(controls.length >= 5, 'knappar och kvotmenyn i mobilhuvudet')
  for (const cls of controls) {
    assert.match(cls, /min-h-\[44px\]/, cls)
    assert.match(cls, /focus-visible:ring-2/, cls)
  }
})
