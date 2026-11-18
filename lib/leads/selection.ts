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
 * Registeruppgifter anges som fakta; webbplatsen märks med källa, omfattning och om den är obekräftad.
 * Dataminimering: e-postadress och telefonnummer behövs inte för mejlets innehåll och skickas aldrig till AI:n.
 */
export function buildLeadContext(lead: LeadResult | undefined): string {
  if (!lead) return ''
  const scb = lead.sourceId === 'scb'
  return [
    // Reservtexten för saknat namn är inget företagsnamn och skickas inte
    [isMissingCompanyName(lead.name) ? '' : lead.name, lead.address].filter(Boolean).join(' | '),
    scb && lead.industry ? `Bransch: ${lead.industry} (enligt SCB:s företagsregister)` : '',
    scb && lead.sizeClass ? `Storlek: ${lead.sizeClass} (enligt SCB:s företagsregister)` : '',
    lead.rating && !scb ? `Betyg på Google: ${lead.rating} (${lead.reviewCount ?? 0} omdömen)` : '',
    lead.website ? `Webbplats: ${lead.website} (${contactNote(lead, { source: lead.websiteSource, status: lead.websiteStatus, scope: 'company' })})` : '',
  ].filter(Boolean).map(line => `- ${line}`).join('\n')
}

/** Det som sparas i pipelinen för ett lead (samma id som i sökresultatet, så att det kan uppdateras). */
export function savedLeadPayload(lead: LeadResult) {
  const scb = lead.sourceId === 'scb'
  return {
    name: lead.name, email: lead.email ?? '', placeId: lead.id,
    website: lead.website, phone: lead.phone, address: lead.address, source: lead.sourceId ?? 'google_places',
    // SCB: bransch, storlek och kontaktuppgifternas källa och säkerhet sparas så att pipelinen kan visa dem igen
    industry: scb ? lead.industry ?? null : null,
    sizeClass: scb ? lead.sizeClass ?? null : null,
    contactMeta: scb && lead.contactStatus === 'loaded' ? {
      phone: { source: lead.phoneSource, status: lead.phoneStatus, scope: lead.phoneScope },
      email: { source: lead.emailSource, status: lead.emailStatus, scope: lead.emailScope },
      website: { source: lead.websiteSource, status: lead.websiteStatus },
    } : null,
  }
}

/** Källa, säkerhet och omfattning för ett sparat leads kontaktuppgifter (samma värden som i sökresultatet). */
export interface SavedContactMeta {
  phone?: { source?: LeadResult['phoneSource']; status?: LeadResult['phoneStatus']; scope?: LeadResult['phoneScope'] }
  email?: { source?: LeadResult['emailSource']; status?: LeadResult['emailStatus']; scope?: LeadResult['emailScope'] }
  website?: { source?: LeadResult['websiteSource']; status?: LeadResult['websiteStatus'] }
}

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | undefined =>
  allowed.includes(value as T) ? value as T : undefined
const CONTACT_STATUSES = ['verified', 'unconfirmed', 'missing', 'blocked', 'suppressed'] as const
const CONTACT_SOURCES = ['scb', 'website'] as const
const SCOPES = ['workplace', 'company'] as const

/** Kontrollerar contactMeta från klienten: bara kända värden sparas, allt annat tas bort. Null om inget finns kvar. */
export function parseSavedContactMeta(value: unknown): SavedContactMeta | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, Record<string, unknown> | null | undefined>
  const contact = (field: 'phone' | 'email') => {
    const f = raw[field]
    if (!f || typeof f !== 'object') return undefined
    const meta = { source: oneOf(f.source, CONTACT_SOURCES), status: oneOf(f.status, CONTACT_STATUSES), scope: oneOf(f.scope, SCOPES) }
    return meta.source || meta.status || meta.scope ? meta : undefined
  }
  const w = raw.website && typeof raw.website === 'object' ? raw.website : null
  const website = w ? { source: oneOf(w.source, ['website'] as const), status: oneOf(w.status, ['verified', 'unconfirmed'] as const) } : null
  const meta: SavedContactMeta = {
    ...(contact('phone') ? { phone: contact('phone') } : {}),
    ...(contact('email') ? { email: contact('email') } : {}),
    ...(website && (website.source || website.status) ? { website } : {}),
  }
  return Object.keys(meta).length ? meta : null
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
