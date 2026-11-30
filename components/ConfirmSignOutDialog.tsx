'use client'
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog'

interface ConfirmSignOutDialogProps {
  busy: boolean
  error: string | null
  onConfirm: () => void
  onCancel: () => void
}

// Bekräftelse innan utloggning (samma dialog som vid radering, men med neutral knapp).
export default function ConfirmSignOutDialog(props: ConfirmSignOutDialogProps) {
  return (
    <ConfirmDeleteDialog idPrefix="sign-out" title="Vill du logga ut?" confirmLabel="Logga ut" busyLabel="Loggar ut…" destructive={false} {...props}
      message="Du kommer att behöva logga in igen för att fortsätta använda Zoltra Leads." />
  )
}
