import type { LeadResult } from '@/lib/types'
import type { LeadContact } from '@/lib/db/types'

// E-postspärr hos SCB (epostSparrTyp, eller reklamspärr som gäller alla kanaler): företaget har avböjt
// marknadsföring via e-post. Zoltra lämnar då inte ut någon e-postadress och söker ingen webbplats
// (app/api/find-leads/contact/route.ts), och mejlförslag kan inte skapas för företaget. Ingen serverkod här, så att
// filen kan användas i klientkomponenter.

export const EMAIL_BLOCKED_NOTICE = 'Företaget har spärrat e-post för marknadsföring hos SCB. Mejlförslag kan därför inte skapas för det här företaget.'
export const EMAIL_UNKNOWN_NOTICE = 'Mejlförslag kan skapas när SCB:s spärrstatus för e-post är kontrollerad. Hämta kontaktuppgifterna först.'

// Säker standard: för SCB-företag krävs en kontrollerad spärrstatus. Bara dessa e-postlägen tillåter mejlförslag:
// verifierad eller obekräftad adress, adress som saknas i registret (kod 1 men ingen adress), och en adress som döljs
// efter en personlig invändning (företaget har inte spärrat e-post). Spärrad, ej kontrollerad eller okänd: blockeras.
const ALLOWED_EMAIL_STATUSES = new Set(['verified', 'unconfirmed', 'missing', 'suppressed'])

export type EmailDraftBlock = 'blocked' | 'unknown' | null

/** Sökresultat: null = mejlförslag tillåtet; 'blocked' = e-postspärr; 'unknown' = spärrstatus inte kontrollerad */
export function resultEmailBlock(lead: Pick<LeadResult, 'sourceId' | 'emailStatus' | 'contactStatus'>): EmailDraftBlock {
  if (lead.sourceId !== 'scb') return null
  if (lead.emailStatus === 'blocked') return 'blocked'
  if (lead.contactStatus !== 'loaded' || !ALLOWED_EMAIL_STATUSES.has(lead.emailStatus ?? '')) return 'unknown'
  return null
}

/** Sparat lead: samma regel, med spärrstatus från sparandet och den senaste dagliga kontrollen */
export function savedEmailBlock(lead: Pick<LeadContact, 'source' | 'contact_meta' | 'scb_check'>): EmailDraftBlock {
  if (lead.source !== 'scb') return null
  const check = lead.scb_check
  if (lead.contact_meta?.email?.status === 'blocked' || (check && check.reason !== 'unverified' && check.hidden.includes('email'))) return 'blocked'
  if (check?.hidden.includes('email') || !ALLOWED_EMAIL_STATUSES.has(lead.contact_meta?.email?.status ?? '')) return 'unknown'
  return null
}

/** Bakåtkompatibla namn: true när mejlförslag inte får skapas (spärr eller okänd status) */
export const resultEmailBlocked = (lead: Pick<LeadResult, 'sourceId' | 'emailStatus' | 'contactStatus'>) => resultEmailBlock(lead) !== null
export const savedEmailBlocked = (lead: Pick<LeadContact, 'source' | 'contact_meta' | 'scb_check'>) => savedEmailBlock(lead) !== null
export const blockNotice = (block: EmailDraftBlock) => block === 'blocked' ? EMAIL_BLOCKED_NOTICE : block === 'unknown' ? EMAIL_UNKNOWN_NOTICE : null
