import type { LeadResult } from '@/lib/types'
import type { LeadContact } from '@/lib/db/types'

// E-postspärr hos SCB (epostSparrTyp, eller reklamspärr som gäller alla kanaler): företaget har avböjt
// marknadsföring via e-post. Zoltra lämnar då inte ut någon e-postadress och söker ingen webbplats
// (app/api/find-leads/contact/route.ts), och mejlförslag kan inte skapas för företaget. Ingen serverkod här, så att
// filen kan användas i klientkomponenter.

export const EMAIL_BLOCKED_NOTICE = 'Företaget har spärrat e-post för marknadsföring hos SCB. Mejlförslag kan därför inte skapas för det här företaget.'

/** Sökresultat från SCB vars e-post är spärrad för marknadsföring (känt efter kontaktuppslaget) */
export function resultEmailBlocked(lead: Pick<LeadResult, 'sourceId' | 'emailStatus'>): boolean {
  return lead.sourceId === 'scb' && lead.emailStatus === 'blocked'
}

/** Sparat SCB-lead vars e-post var spärrad när det sparades eller vid den senaste dagliga kontrollen */
export function savedEmailBlocked(lead: Pick<LeadContact, 'source' | 'contact_meta' | 'scb_check'>): boolean {
  if (lead.source !== 'scb') return false
  if (lead.contact_meta?.email?.status === 'blocked') return true
  const check = lead.scb_check
  return Boolean(check && check.reason !== 'unverified' && check.hidden.includes('email'))
}
