import type { LeadContact, LeadStatus } from '@/lib/db/types'

// Filtrering och sortering av pipelinen (bara i webbläsaren, på redan hämtade sparade leads).
// Datum jämförs som kalenderdatum ÅÅÅÅ-MM-DD mot användarens lokala dag – ingen tidszonsomräkning.

export type FollowUpFilter = 'alla' | 'forsenade' | 'idag' | 'kommande' | 'utan_datum'
export type FollowUpSort = 'standard' | 'tidigast' | 'senast'

export const FOLLOW_UP_FILTERS: { value: FollowUpFilter; label: string }[] = [
  { value: 'alla', label: 'Alla' },
  { value: 'forsenade', label: 'Försenade' },
  { value: 'idag', label: 'Idag' },
  { value: 'kommande', label: 'Kommande' },
  { value: 'utan_datum', label: 'Utan datum' },
]

export const FOLLOW_UP_SORTS: { value: FollowUpSort; label: string }[] = [
  { value: 'standard', label: 'Senast uppdaterad' },
  { value: 'tidigast', label: 'Uppföljning, tidigast först' },
  { value: 'senast', label: 'Uppföljning, senast först' },
]

/** Dagens lokala kalenderdatum som ÅÅÅÅ-MM-DD. */
export function localToday(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Uppföljningsdatumets läge jämfört med idag. ÅÅÅÅ-MM-DD kan jämföras som text. */
export function followUpState(date: string | null | undefined, today: string): Exclude<FollowUpFilter, 'alla'> {
  if (!date) return 'utan_datum'
  return date < today ? 'forsenade' : date === today ? 'idag' : 'kommande'
}

/** Filtrerar på status och uppföljning och sorterar; leads utan datum hamnar alltid sist vid datumsortering. */
export function filterPipeline(leads: LeadContact[], options: { status: LeadStatus | 'alla'; followUp: FollowUpFilter; sort: FollowUpSort }, today: string): LeadContact[] {
  const filtered = leads.filter(l =>
    (options.status === 'alla' || l.status === options.status) &&
    (options.followUp === 'alla' || followUpState(l.next_follow_up, today) === options.followUp))
  if (options.sort === 'standard') return filtered
  const direction = options.sort === 'tidigast' ? 1 : -1
  return [...filtered].sort((a, b) => {
    if (!a.next_follow_up || !b.next_follow_up) return (a.next_follow_up ? 0 : 1) - (b.next_follow_up ? 0 : 1)
    return a.next_follow_up < b.next_follow_up ? -direction : a.next_follow_up > b.next_follow_up ? direction : 0
  })
}
