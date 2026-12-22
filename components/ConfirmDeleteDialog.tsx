'use client'
import { useRef, type ReactNode } from 'react'
import { useDialogFocus } from '@/components/useDialogFocus'

interface ConfirmDeleteDialogProps {
  /** Prefix för elementens id (rubrik och beskrivning) */
  idPrefix: string
  title: string
  message: ReactNode
  confirmLabel: string
  busyLabel: string
  busy: boolean
  error: string | null
  onConfirm: () => void
  onCancel: () => void
  /** Röd bekräftelseknapp (radering). False: neutral knapp, t.ex. för utloggning. */
  destructive?: boolean
}

// Bekräftelse innan något raderas. Fokus börjar på Avbryt; Escape och klick utanför avbryter
// (inte medan raderingen pågår). Fel visas i dialogen så att användaren kan försöka igen.
export default function ConfirmDeleteDialog({ idPrefix, title, message, confirmLabel, busyLabel, busy, error, onConfirm, onCancel, destructive = true }: ConfirmDeleteDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancel = () => { if (!busy) onCancel() }
  useDialogFocus(dialogRef, cancel)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={e => { if (e.target === e.currentTarget) cancel() }}>
      <div ref={dialogRef} role="alertdialog" aria-modal="true" tabIndex={-1} aria-labelledby={`${idPrefix}-title`} aria-describedby={`${idPrefix}-desc`}
        className="focus:outline-none w-full max-w-sm max-h-[90vh] overflow-y-auto bg-white rounded-2xl shadow-lg px-6 py-6 space-y-4">
        <h2 id={`${idPrefix}-title`} className="text-lg font-bold text-slate-900">{title}</h2>
        <p id={`${idPrefix}-desc`} className="text-sm text-slate-700">{message}</p>
        {error && <p role="alert" className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={cancel} disabled={busy} autoFocus
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60">
            Avbryt
          </button>
          <button type="button" onClick={onConfirm} disabled={busy}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-60 ${destructive ? 'bg-red-600 hover:bg-red-700' : 'bg-slate-900 hover:bg-slate-800'}`}>
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
