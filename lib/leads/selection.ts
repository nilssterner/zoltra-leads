import { LeadResult } from '@/lib/types'

/**
 * Det lead som användaren valde, identifierat med sitt unika id (SCB: arbetsställets CFAR-nummer).
 * Flera arbetsställen kan ha samma namn, så namnet räcker inte. Har användaren själv ändrat mottagarens
 * namn efter valet används inget lead (ingen leadkontext om fel företag).
 */
export function findSelectedLead(leads: LeadResult[], selectedId: string | null, prospectName: string): LeadResult | undefined {
  if (!selectedId) return undefined
  const lead = leads.find(l => l.id === selectedId)
  return lead && lead.name === prospectName ? lead : undefined
}

/** Endast verifierade uppgifter från leadkällan skickas som leadkontext (inte AI:ns rankningsmotivering). */
export function buildLeadContext(lead: LeadResult | undefined): string {
  if (!lead) return ''
  return [
    [lead.name, lead.address, lead.phone, lead.website, lead.email].filter(Boolean).join(' | '),
    lead.sourceId === 'scb' && lead.industry ? `Bransch: ${lead.industry} (enligt SCB:s företagsregister)` : '',
    lead.sourceId === 'scb' && lead.sizeClass ? `Storlek: ${lead.sizeClass} (enligt SCB:s företagsregister)` : '',
    lead.rating && lead.sourceId !== 'scb' ? `Betyg på Google: ${lead.rating} (${lead.reviewCount ?? 0} omdömen)` : '',
  ].filter(Boolean).map(line => `- ${line}`).join('\n')
}

/** Det som sparas i pipelinen för ett lead (samma id som i sökresultatet, så att det kan uppdateras). */
export function savedLeadPayload(lead: LeadResult) {
  return {
    name: lead.name, email: lead.email ?? '', placeId: lead.id,
    website: lead.website, phone: lead.phone, address: lead.address, source: lead.sourceId ?? 'google_places',
  }
}

/** Leads som sparades medan kontaktuppgifterna hämtades och som nu har fått dem. */
export function enrichedAfterSave(leads: LeadResult[], savedWhilePending: ReadonlySet<string>): LeadResult[] {
  return leads.filter(l => savedWhilePending.has(l.id) && l.contactStatus === 'loaded')
}
