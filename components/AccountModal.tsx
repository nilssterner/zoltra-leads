'use client'
import { useRef, useState } from 'react'
import { useDialogFocus } from '@/components/useDialogFocus'
import BillingSection from '@/components/BillingSection'

// Kontoinställningar: export av egna uppgifter och radering av konto. Båda kräver lösenord.

interface AccountModalProps {
  email: string
  onClose: () => void
}

const inputClass = 'w-full px-4 py-3 text-sm rounded-xl border border-slate-200 bg-white text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition'

async function errorMessage(res: Response): Promise<string> {
  if (res.status === 429) return 'För många försök. Vänta en stund och försök igen.'
  const data = await res.json().catch(() => ({}))
  return data.error ?? 'Något gick fel. Försök igen om en stund.'
}

export default function AccountModal({ email, onClose }: AccountModalProps) {
  const [exportPassword, setExportPassword] = useState('')
  const [exportState, setExportState] = useState<{ loading: boolean; error: string; done: boolean }>({ loading: false, error: '', done: false })
  const [deletePassword, setDeletePassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [deleteState, setDeleteState] = useState<{ loading: boolean; error: string }>({ loading: false, error: '' })

  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(dialogRef, onClose)

  const handleExport = async (e: React.FormEvent) => {
    e.preventDefault()
    setExportState({ loading: true, error: '', done: false })
    const res = await fetch('/api/account/export', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: exportPassword }),
    }).catch(() => null)
    if (!res?.ok) {
      setExportState({ loading: false, error: res ? await errorMessage(res) : 'Kunde inte ansluta till servern.', done: false })
      return
    }
    const url = URL.createObjectURL(await res.blob())
    const a = document.createElement('a')
    a.href = url
    a.download = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'zoltra-export.json'
    a.click()
    URL.revokeObjectURL(url)
    setExportPassword('')
    setExportState({ loading: false, error: '', done: true })
  }

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault()
    setDeleteState({ loading: true, error: '' })
    const res = await fetch('/api/account/delete', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: deletePassword, confirmation }),
    }).catch(() => null)
    if (!res?.ok) {
      setDeleteState({ loading: false, error: res ? await errorMessage(res) : 'Kunde inte ansluta till servern.' })
      return
    }
    window.location.href = '/'
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div ref={dialogRef} role="dialog" aria-modal="true" tabIndex={-1} aria-labelledby="account-title" className="focus:outline-none w-full max-w-md max-h-[90vh] overflow-y-auto bg-white rounded-2xl shadow-lg">
        <div className="flex items-center justify-between px-6 pt-6 pb-4 border-b border-slate-100">
          <div>
            <h2 id="account-title" className="text-lg font-bold text-slate-900">Ditt konto</h2>
            <p className="text-xs text-slate-500 mt-0.5">{email}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Stäng" className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            <svg aria-hidden="true" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <BillingSection />

        <form onSubmit={handleExport} className="px-6 py-5 space-y-3 border-b border-slate-100">
          <h3 className="text-sm font-semibold text-slate-900">Exportera dina uppgifter</h3>
          <p className="text-xs text-slate-600">
            Du får en JSON-fil med ditt konto, din företagsprofil, dina inställningar, din förbrukning, din historik och dina sparade leads.
          </p>
          <label className="block text-xs font-medium text-slate-700">Lösenord
            <input type="password" className={inputClass + ' mt-1.5'} value={exportPassword} onChange={e => setExportPassword(e.target.value)} autoComplete="current-password" required />
          </label>
          {exportState.error && <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{exportState.error}</p>}
          {exportState.done && <p className="text-xs text-slate-600">Filen har laddats ner.</p>}
          <button type="submit" disabled={exportState.loading} className="w-full py-2.5 rounded-xl border border-slate-200 text-slate-800 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60 transition-colors">
            {exportState.loading ? 'Förbereder…' : 'Ladda ner mina uppgifter'}
          </button>
        </form>

        <form onSubmit={handleDelete} className="px-6 py-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">Radera konto</h3>
          <p className="text-xs text-slate-600">
            Ditt konto, din företagsprofil, din historik, dina sparade leads och dina krediter raderas och kan inte återställas.
            Ett hashvärde av din e-postadress sparas för att gratiskrediterna inte ska kunna tas ut igen.
          </p>
          <label className="block text-xs font-medium text-slate-700">Lösenord
            <input type="password" className={inputClass + ' mt-1.5'} value={deletePassword} onChange={e => setDeletePassword(e.target.value)} autoComplete="current-password" required />
          </label>
          <label className="block text-xs font-medium text-slate-700">Skriv RADERA för att bekräfta
            <input className={inputClass + ' mt-1.5'} value={confirmation} onChange={e => setConfirmation(e.target.value)} autoComplete="off" required />
          </label>
          {deleteState.error && <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{deleteState.error}</p>}
          <button type="submit" disabled={deleteState.loading || confirmation !== 'RADERA'} className="w-full py-2.5 rounded-xl border border-red-300 text-red-700 text-sm font-semibold hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
            {deleteState.loading ? 'Raderar…' : 'Radera mitt konto'}
          </button>
        </form>
      </div>
    </div>
  )
}
