'use client'
import { useRef } from 'react'
import { useDialogFocus } from '@/components/useDialogFocus'

interface ConfirmDeleteSearchDialogProps {
  label: string
  busy: boolean
  error: string | null
  onConfirm: () => void
  onCancel: () => void
}

// Bekräftelse innan en sparad sökning raderas. Fokus börjar på Avbryt; Escape och klick utanför avbryter
// (inte medan raderingen pågår).
export default function ConfirmDeleteSearchDialog({ label, busy, error, onConfirm, onCancel }: ConfirmDeleteSearchDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancel = () => { if (!busy) onCancel() }
  useDialogFocus(dialogRef, cancel)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={e => { if (e.target === e.currentTarget) cancel() }}>
      <div ref={dialogRef} role="alertdialog" aria-modal="true" tabIndex={-1} aria-labelledby="delete-search-title" aria-describedby="delete-search-desc"
        className="focus:outline-none w-full max-w-sm bg-white rounded-2xl shadow-lg px-6 py-6 space-y-4">
        <h2 id="delete-search-title" className="text-lg font-bold text-slate-900">Radera sökningen?</h2>
        <p id="delete-search-desc" className="text-sm text-slate-700">
          Sökningen <span className="font-medium">{label || 'Sökning'}</span> och dess resultat tas bort från sökhistoriken. Det går inte att ångra.
        </p>
        {error && <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={cancel} disabled={busy} autoFocus
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60">
            Avbryt
          </button>
          <button type="button" onClick={onConfirm} disabled={busy}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60">
            {busy ? 'Raderar…' : 'Radera'}
          </button>
        </div>
      </div>
    </div>
  )
}
