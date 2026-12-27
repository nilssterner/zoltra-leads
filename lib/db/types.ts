import type { SavedContactMeta } from '@/lib/leads/selection'
export type Provider = 'gmail' | 'outlook'
export type OutboxStatus = 'sent' | 'failed' | 'replied'
export type EnrollmentStatus = 'active' | 'replied' | 'completed' | 'cancelled'
export type LeadStatus = 'ny' | 'kontaktad' | 'svarat' | 'möte_bokat' | 'avböjt'

export interface ConnectedAccount {
  id: string
  user_id: string
  provider: Provider
  email: string
  access_token: string
  refresh_token: string | null
  expires_at: Date
  created_at: Date
}

export interface OutboxEntry {
  id: string
  user_id: string
  enrollment_id: string | null
  lead_email: string
  lead_name: string
  subject: string
  body: string
  status: OutboxStatus
  thread_id: string | null
  message_id: string | null
  sent_at: Date | null
  created_at: Date
}

export interface SequenceStep {
  delay_days: number
  subject: string
  body: string
}

export interface Sequence {
  id: string
  user_id: string
  name: string
  steps: SequenceStep[]
  created_at: Date
}

export interface SequenceEnrollment {
  id: string
  sequence_id: string
  user_id: string
  lead_email: string
  lead_name: string
  current_step: number
  status: EnrollmentStatus
  next_send_at: Date
  started_at: Date
}

export interface LeadContact {
  id: string
  user_id: string
  name: string
  email: string
  company: string
  status: LeadStatus
  notes: string
  place_id: string | null
  website: string
  phone: string
  address: string
  /** Datakälla ('scb' eller 'google_places'); null för äldre sparade leads */
  source?: string | null
  /** SCB: bransch och storleksklass när leadet sparades; null för äldre sparade leads och Google Places */
  industry?: string | null
  size_class?: string | null
  /** Kontaktuppgifternas källa och säkerhet när leadet sparades (lib/leads/selection.ts); null för äldre leads */
  contact_meta?: SavedContactMeta | null
  /** Nästa uppföljning, ÅÅÅÅ-MM-DD; null om inget datum är satt */
  next_follow_up?: string | null
  /** När registeruppgifterna från SCB rensades efter lagringstiden (lib/leads/scbRetention.ts); annars null */
  scb_purged_at?: Date | string | null
  created_at: Date
  updated_at: Date
  /** Endast i API-svar: kontaktuppgifter som döljs efter en invändning (lib/leads/suppression.ts) */
  suppressed?: ('email' | 'phone')[]
  /** Endast i API-svar: kontaktuppgifter som döljs på grund av SCB:s spärrstatus (lib/leads/scbChecks.ts) */
  scb_check?: { reason: 'unverified' | 'advertising' | 'channel'; hidden: ('email' | 'phone')[] }
}

export const LEAD_STATUSES: { value: LeadStatus; label: string }[] = [
  { value: 'ny', label: 'Ny' },
  { value: 'kontaktad', label: 'Kontaktad' },
  { value: 'svarat', label: 'Svarat' },
  { value: 'möte_bokat', label: 'Möte bokat' },
  { value: 'avböjt', label: 'Avböjt' },
]
