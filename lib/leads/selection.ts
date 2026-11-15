import { LeadResult } from '@/lib/types'
import { isMissingCompanyName } from '@/lib/leads/companyName'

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

/**
 * Branschfältet i mejlgeneratorn när ett lead väljs: i första hand det valda företagets bransch enligt SCB.
 * Saknas den används sökningens bransch bara om den är ett enda sökord – inte hela målgruppen
 * ("byggföretag, elektriker"), som kan beskriva andra företag än det valda. Fältet kan redigeras efteråt.
 */
export function prospectIndustryFor(lead: LeadResult, searchIndustry: string): string {
  if (lead.sourceId === 'scb' && lead.industry?.trim()) return lead.industry.trim()
  const terms = searchIndustry.split(/,| och | eller | & |\/|;/i).map(t => t.trim()).filter(Boolean)
  return terms.length === 1 ? terms[0] : ''
}

type ContactMeta = { source?: 'scb' | 'website'; status?: string; scope?: 'workplace' | 'company' }

/** Källa och säkerhet för en kontaktuppgift, så att AI:n inte behandlar osäkra uppgifter som fakta om arbetsstället. */
function contactNote(lead: LeadResult, meta: ContactMeta): string {
  if (lead.sourceId !== 'scb') return 'enligt Google Places, gäller företaget'
  const parts = [
    meta.source === 'scb' ? 'enligt SCB:s företagsregister' : 'från företagets webbplats',
    meta.source === 'scb' && meta.scope !== 'company' ? 'gäller arbetsstället' : 'gäller företaget, inte nödvändigtvis detta arbetsställe',
  ]
  if (meta.status !== 'verified') parts.push('obekräftad, kan tillhöra ett annat företag')
  return parts.join(', ')
}

/**
 * Leadkällans uppgifter som leadkontext till mejlförslagen (inte AI:ns rankningsmotivering).
 * Registeruppgifter anges som fakta; kontaktuppgifter märks med källa, omfattning och om de är obekräftade.
 */
export function buildLeadContext(lead: LeadResult | undefined): string {
  if (!lead) return ''
  const scb = lead.sourceId === 'scb'
  const emailNote = scb ? contactNote(lead, { source: lead.emailSource, status: lead.emailStatus, scope: lead.emailScope })
    : 'hittad på företagets webbplats, gäller företaget'
  return [
    // Reservtexten för saknat namn är inget företagsnamn och skickas inte
    [isMissingCompanyName(lead.name) ? '' : lead.name, lead.address].filter(Boolean).join(' | '),
    scb && lead.industry ? `Bransch: ${lead.industry} (enligt SCB:s företagsregister)` : '',
    scb && lead.sizeClass ? `Storlek: ${lead.sizeClass} (enligt SCB:s företagsregister)` : '',
    lead.rating && !scb ? `Betyg på Google: ${lead.rating} (${lead.reviewCount ?? 0} omdömen)` : '',
    lead.phone ? `Telefon: ${lead.phone} (${contactNote(lead, { source: lead.phoneSource, status: lead.phoneStatus, scope: lead.phoneScope })})` : '',
    lead.email ? `E-post: ${lead.email} (${emailNote})` : '',
    lead.website ? `Webbplats: ${lead.website} (${contactNote(lead, { source: lead.websiteSource, status: lead.websiteStatus, scope: 'company' })})` : '',
  ].filter(Boolean).map(line => `- ${line}`).join('\n')
}

/** Det som sparas i pipelinen för ett lead (samma id som i sökresultatet, så att det kan uppdateras). */
export function savedLeadPayload(lead: LeadResult) {
  return {
    name: lead.name, email: lead.email ?? '', placeId: lead.id,
    website: lead.website, phone: lead.phone, address: lead.address, source: lead.sourceId ?? 'google_places',
  }
}

/** Sparade lead-id efter att ett lead tagits bort i pipelinen (place_id är sökresultatets lead-id). */
export function withoutSavedLead(saved: ReadonlySet<string>, placeId: string | null): Set<string> {
  const next = new Set(saved)
  if (placeId) next.delete(placeId)
  return next
}

/** Leads som sparades medan kontaktuppgifterna hämtades och som nu har fått dem. */
export function enrichedAfterSave(leads: LeadResult[], savedWhilePending: ReadonlySet<string>): LeadResult[] {
  return leads.filter(l => savedWhilePending.has(l.id) && l.contactStatus === 'loaded')
}

type Field<S> = { value: string | null; status: S; source?: 'scb' | 'website'; scope?: 'workplace' | 'company' }
/** Svaret från kontaktuppslaget (/api/find-leads/contact), som det också sparas i sökhistoriken. */
export interface ContactResponse {
  contactStatus: 'loaded' | 'unavailable'
  phone: Field<NonNullable<LeadResult['phoneStatus']>>
  email: Field<NonNullable<LeadResult['emailStatus']>>
  website?: { value: string | null; status: 'verified' | 'unconfirmed' | 'missing'; source?: 'website'; reason?: string }
}

/** Kontaktuppslagets svar (eller null vid fel) tillämpat på ett lead. */
export function applyContact(lead: LeadResult, data: ContactResponse | null, failed = false): LeadResult {
  if (data?.contactStatus !== 'loaded') return { ...lead, contactStatus: data?.contactStatus === 'unavailable' ? 'unavailable' : failed ? 'failed' : 'unavailable' }
  return {
    ...lead, contactStatus: 'loaded', phone: data.phone.value ?? '', phoneStatus: data.phone.status, phoneSource: data.phone.source, phoneScope: data.phone.scope,
    email: data.email.value, emailStatus: data.email.status, emailSource: data.email.source, emailScope: data.email.scope,
    website: data.website?.value ?? '', websiteSource: data.website?.source, websiteStatus: data.website?.value && data.website.status !== 'missing' ? data.website.status : undefined,
    websiteReason: data.website?.value ? undefined : data.website?.reason,
  }
}

/** Leads från en sparad sökning med de kontaktuppgifter som hämtades då. Övriga hämtas inte på nytt. */
export function restoreSearchLeads(results: LeadResult[], contacts: Record<string, unknown>): LeadResult[] {
  return results.map(lead => {
    const stored = contacts[lead.id] as ContactResponse | undefined
    return stored ? applyContact(lead, stored) : { ...lead, contactStatus: lead.sourceId === 'scb' ? 'not_loaded' : lead.contactStatus }
  })
}
