'use client'
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog'

interface ConfirmDeleteSearchDialogProps {
  label: string
  busy: boolean
  error: string | null
  onConfirm: () => void
  onCancel: () => void
}

// Bekräftelse innan en sparad sökning raderas.
export default function ConfirmDeleteSearchDialog({ label, ...props }: ConfirmDeleteSearchDialogProps) {
  return (
    <ConfirmDeleteDialog idPrefix="delete-search" title="Radera sökningen?" confirmLabel="Radera" busyLabel="Raderar…" {...props}
      message={<>Sökningen <span className="font-medium">{label || 'Sökning'}</span> och dess resultat tas bort från sökhistoriken. Det går inte att ångra.</>} />
  )
}
