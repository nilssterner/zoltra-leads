'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { authClient } from '@/lib/authClient'

// Sidan som länken i mejlet "Välj ett nytt lösenord" leder till (?token=…).

const inputClass = "w-full px-4 py-3 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition"

export default function AterstallLosenordPage() {
  const [token, setToken] = useState<string | null>(null)
  const [linkError, setLinkError] = useState(false)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    setToken(params.get('token'))
    setLinkError(Boolean(params.get('error')) || !params.get('token'))
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    if (password.length < 8) { setError('Lösenordet måste vara minst 8 tecken.'); return }
    if (password !== confirm) { setError('Lösenorden matchar inte.'); return }
    if (!token) return

    setLoading(true)
    const { error: resetError } = await authClient.resetPassword({ newPassword: password, token })
    setLoading(false)
    if (resetError) {
      setError(resetError.status === 429
        ? 'För många försök. Vänta en stund och försök igen.'
        : 'Länken är ogiltig eller har gått ut. Begär en ny länk via Glömt lösenord.')
      return
    }
    setDone(true)
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center">
        <Link href="/" className="font-semibold text-slate-900 text-sm hover:text-blue-600 transition-colors">
          ← Tillbaka till Zoltra
        </Link>
      </header>
      <main className="max-w-sm mx-auto px-4 py-12">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <h1 className="text-lg font-bold text-slate-900 mb-1">Välj ett nytt lösenord</h1>
          {done ? (
            <div className="mt-4 space-y-4">
              <p className="text-sm text-slate-600">Ditt lösenord är ändrat. Alla tidigare inloggningar har avslutats.</p>
              <Link href="/" className="block w-full text-center py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors">
                Gå till Zoltra och logga in
              </Link>
            </div>
          ) : linkError ? (
            <p className="mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              Länken är ogiltig eller har gått ut. Begär en ny länk via Glömt lösenord när du loggar in.
            </p>
          ) : (
            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="reset-password" className="block text-xs font-medium text-slate-700 mb-1.5">Nytt lösenord</label>
                <input id="reset-password" type="password" className={inputClass} placeholder="Minst 8 tecken" value={password}
                  onChange={e => setPassword(e.target.value)} autoComplete="new-password" required autoFocus />
              </div>
              <div>
                <label htmlFor="reset-password-confirm" className="block text-xs font-medium text-slate-700 mb-1.5">Upprepa lösenordet</label>
                <input id="reset-password-confirm" type="password" className={inputClass} value={confirm}
                  onChange={e => setConfirm(e.target.value)} autoComplete="new-password" required />
              </div>
              {error && <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
              <button type="submit" disabled={loading}
                className="w-full py-3 rounded-xl bg-slate-900 text-white font-semibold text-sm hover:bg-slate-800 disabled:opacity-60 transition-colors">
                {loading ? 'Sparar…' : 'Spara nytt lösenord'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  )
}
