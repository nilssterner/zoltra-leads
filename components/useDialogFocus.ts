'use client'
import { useEffect, useRef, type RefObject } from 'react'

// Tangentbordsbeteende för modala dialoger: Escape stänger, Tabb stannar inom dialogen, fokus flyttas in när
// dialogen öppnas (om inget fält redan har autoFocus) och tillbaka till elementet som öppnade den när den stängs.

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Vart Tabb ska flytta fokus för att stanna i dialogen: första/sista elementet när fokus annars skulle lämna den,
 * null när dialogen saknar fokuserbara element (stanna kvar), undefined när webbläsarens vanliga Tabb räcker.
 */
export function tabTarget<T>(focusable: T[], active: unknown, shiftKey: boolean, insideDialog: boolean): T | null | undefined {
  if (!focusable.length) return null
  const first = focusable[0], last = focusable[focusable.length - 1]
  if (shiftKey && (active === first || !insideDialog)) return last
  if (!shiftKey && (active === last || !insideDialog)) return first
  return undefined
}

export function useDialogFocus(dialogRef: RefObject<HTMLElement>, onClose: () => void) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // Sparas vid första renderingen, innan autoFocus i dialogen hinner flytta fokus
  const openerRef = useRef(typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null)

  useEffect(() => {
    const opener = openerRef.current
    const dialog = dialogRef.current
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus()

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onCloseRef.current(); return }
      const root = dialogRef.current
      if (e.key !== 'Tab' || !root) return
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
      const active = document.activeElement
      const target = tabTarget(focusable, active, e.shiftKey, root.contains(active) && active !== root)
      if (target === undefined) return
      e.preventDefault()
      target?.focus()
    }
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('keydown', handleKey)
      opener?.focus?.()
    }
  }, [dialogRef])
}
