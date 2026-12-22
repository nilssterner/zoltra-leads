'use client'
import { useState, useEffect, useRef } from 'react'
import { authClient } from '@/lib/authClient'
import { useDialogFocus } from '@/components/useDialogFocus'

function authErrorMessage(code: string | undefined, status: number, message?: string): string {
  if (status === 429) return 'För många försök. Vänta en stund och försök igen.'
  switch (code) {
    // Mejltjänsten saknas: serverns förklaring visas, och inget besked om skickat mejl ges
    case 'REGISTRATION_UNAVAILABLE':
    case 'EMAIL_UNAVAILABLE':
      return message || 'Vi kan inte skicka mejl just nu. Försök igen senare.'
    case 'USER_ALREADY_EXISTS':
    case 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL':
      return 'Det finns redan ett konto med den här e-postadressen. Logga in i stället.'
    case 'INVALID_EMAIL_OR_PASSWORD':
      return 'Fel e-postadress eller lösenord.'
    case 'EMAIL_NOT_VERIFIED':
      return 'Du behöver bekräfta din e-postadress först. Vi har skickat en ny verifieringslänk till din inkorg.'
    case 'INVALID_EMAIL':
      return 'Ange en giltig e-postadress.'
    case 'DISPOSABLE_EMAIL':
      return 'Tillfälliga e-postadresser kan inte användas. Registrera dig med din vanliga e-postadress.'
    case 'PASSWORD_TOO_SHORT':
      return 'Lösenordet måste vara minst 8 tecken.'
    case 'PASSWORD_TOO_LONG':
      return 'Lösenordet får vara högst 128 tecken.'
    default:
      return 'Något gick fel. Försök igen om en stund.'
  }
}

interface AuthModalProps {
  mode: 'login' | 'register' | 'forgot'
  onClose: () => void
  onSwitchMode: (mode: 'login' | 'register' | 'forgot') => void
}

export default function AuthModal({ mode, onClose, onSwitchMode }: AuthModalProps) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const doneButtonRef = useRef<HTMLButtonElement>(null)

  useDialogFocus(dialogRef, onClose)

  // Formuläret ersätts av bekräftelsen: flytta fokus dit så att det inte hamnar utanför dialogen
  useEffect(() => { if (done) doneButtonRef.current?.focus() }, [done])

  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')

    if (!email.includes('@')) { setError('Ange en giltig e-postadress.'); return }

    // Glömt lösenord: samma svar oavsett om kontot finns, så att konton inte kan kartläggas
    if (mode === 'forgot') {
      setLoading(true)
      const { error: resetError } = await authClient.requestPasswordReset({ email, redirectTo: '/aterstall-losenord' })
      setLoading(false)
      if (resetError) { setError(authErrorMessage(resetError.code, resetError.status, resetError.message)); return }
      setDone(true)
      return
    }

    if (password.length < 8) { setError('Lösenordet måste vara minst 8 tecken.'); return }

    setLoading(true)
    const callbackURL = '/#app'
    const { error: authError } = mode === 'register'
      ? await authClient.signUp.email({ email, password, name: '', callbackURL })
      : await authClient.signIn.email({ email, password, callbackURL })
    setLoading(false)

    if (authError) { setError(authErrorMessage(authError.code, authError.status, authError.message)); return }
    if (mode === 'login') { onClose(); return }
    setDone(true)
  }

  const inputClass = "w-full px-4 py-3 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div ref={dialogRef} role="dialog" aria-modal="true" tabIndex={-1} aria-labelledby="auth-title" aria-describedby="auth-description" className="focus:outline-none w-full max-w-sm max-h-[90vh] overflow-y-auto bg-white rounded-2xl shadow-lg">
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-slate-100">
          <div>
            <h2 id="auth-title" className="text-lg font-bold text-slate-900">
              {mode === 'login' ? 'Logga in' : mode === 'forgot' ? 'Glömt lösenord' : 'Skapa konto'}
            </h2>
            <p id="auth-description" className="text-xs text-slate-500 mt-0.5">
              {mode === 'login'
                ? 'Välkommen tillbaka till Zoltra'
                : mode === 'forgot'
                  ? 'Vi skickar en länk så att du kan välja ett nytt lösenord'
                  : 'Kom igång med Zoltra gratis'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Stäng"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <svg aria-hidden="true" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="px-6 py-5">
          {done ? (
            <div className="text-center py-6">
              <div className="w-12 h-12 rounded-full bg-green-100 flex items-center justify-center mx-auto mb-4">
                <svg aria-hidden="true" className="w-6 h-6 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              </div>
              {mode === 'forgot' ? (
                <>
                  <p className="font-semibold text-slate-900 mb-1">Kolla din inkorg</p>
                  <p className="text-sm text-slate-500">
                    Om det finns ett konto för {email} har vi skickat en länk för att välja ett nytt lösenord. Länken gäller i en timme.
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold text-slate-900 mb-1">Tack för din registrering!</p>
                  <p className="text-sm text-slate-500">
                    Vi har skickat en verifieringslänk till {email}. Klicka på länken för att aktivera ditt konto.
                  </p>
                </>
              )}
              <button
                ref={doneButtonRef}
                type="button"
                onClick={onClose}
                className="mt-5 w-full py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors"
              >
                Stäng
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1.5">E-postadress</label>
                <input
                  id="auth-email"
                  type="email"
                  className={inputClass}
                  placeholder="din@gmail.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  autoComplete="email"
                  autoFocus
                  required
                />
              </div>
              {mode !== 'forgot' && (
              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1.5">Lösenord</label>
                <input
                  id="auth-password"
                  type="password"
                  className={inputClass}
                  placeholder={mode === 'register' ? 'Minst 8 tecken' : '••••••••'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  required
                />
                {mode === 'login' && (
                  <button type="button" onClick={() => onSwitchMode('forgot')} className="mt-1.5 text-xs text-blue-600 hover:underline">
                    Glömt lösenord?
                  </button>
                )}
              </div>
              )}

              {error && (
                <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-slate-900 text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-60 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <svg aria-hidden="true" className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                    </svg>
                    {mode === 'login' ? 'Loggar in…' : mode === 'forgot' ? 'Skickar…' : 'Skapar konto…'}
                  </>
                ) : (
                  mode === 'login' ? 'Logga in' : mode === 'forgot' ? 'Skicka länk' : 'Skapa konto'
                )}
              </button>

              {mode === 'register' && (
                <p className="text-xs text-slate-500">
                  Genom att skapa ett konto godkänner du våra{' '}
                  <a href="/villkor" target="_blank" rel="noreferrer" className="text-blue-700 underline">användarvillkor</a>.
                  Läs om hur vi behandlar personuppgifter i vår{' '}
                  <a href="/integritet" target="_blank" rel="noreferrer" className="text-blue-700 underline">integritetspolicy</a>
                  {' '}och om{' '}
                  <a href="/cookies" target="_blank" rel="noreferrer" className="text-blue-700 underline">cookies</a>.
                </p>
              )}

              <p className="text-center text-xs text-slate-500 pt-1">
                {mode === 'forgot' ? (
                  <>Kom du ihåg lösenordet?{' '}
                    <button type="button" onClick={() => onSwitchMode('login')} className="text-blue-600 font-medium hover:underline">
                      Logga in
                    </button>
                  </>
                ) : mode === 'login' ? (
                  <>Inget konto?{' '}
                    <button type="button" onClick={() => onSwitchMode('register')} className="text-blue-600 font-medium hover:underline">
                      Registrera dig
                    </button>
                  </>
                ) : (
                  <>Har du redan ett konto?{' '}
                    <button type="button" onClick={() => onSwitchMode('login')} className="text-blue-600 font-medium hover:underline">
                      Logga in
                    </button>
                  </>
                )}
              </p>
            </form>
          )}
          {process.env.NODE_ENV === 'development' && (
            <p className="mt-4 text-center text-xs text-slate-500">
              Lokalt testläge: verifieringslänkar finns i{' '}
              <a href="/testmejl" target="_blank" rel="noreferrer" className="text-blue-700 underline">testinkorgen</a>.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
