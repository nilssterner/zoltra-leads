import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { enforceRateLimit } from '@/lib/rateLimit'
import { activeLeadSource } from '@/lib/leads/sources'
import { getWorkplaceContact, ScbError, scbErrorKind } from '@/lib/leads/scb'
import { safeError } from '@/lib/log'
import { verifiedWebsite, websiteWithinBudget, extractEmails, extractPhone } from '@/lib/leads/websiteContact'
import { bestEmail, emailRole } from '@/lib/leads/emailRole'
import { loadSuppressions, suppressionKeyConfigured, SuppressionUnavailableError } from '@/lib/leads/suppression'
import { saveSearchContact, searchContainsLead } from '@/lib/leadSearches'
import { contactGrantAllows } from '@/lib/leads/contactGrant'

// Telefon och e-post för ETT arbetsställe ur SCB:s register, hämtas efter att sökresultatet visats.
// Ingår i den redan betalda sökningen (inga krediter). Spärrar respekteras. Begränsat per konto.
// Bara arbetsställen ur en egen, lyckad sökning: en signerad behörighet från sökningen (lib/leads/contactGrant.ts)
// eller en egen sparad sökning i sökhistoriken som innehåller leadet. Annars 403 och inget SCB-anrop.
// Spärrade kontaktuppgifter (invändning mot direktmarknadsföring, lib/leads/suppression.ts) lämnas aldrig ut och
// används inte för att hitta webbplatsen. Kan spärrlistan inte kontrolleras lämnas inga kontaktuppgifter ut (503).
export const dynamic = 'force-dynamic'
// SCB-uppslaget (≤ 15 s plus kö) och webbplatssteget (≤ 20 s, websiteWithinBudget) ryms här. Utan värde gäller
// plattformens standardgräns, och en avbruten funktion gav klienten ett tillfälligt fel trots att SCB svarat.
export const maxDuration = 60
// Webbplatssteget avslutas senast så här långt in i anropet (marginal till maxDuration för svar och sparande)
const ROUTE_BUDGET_MS = 50_000

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in.' }, { status: 401 })
  if (activeLeadSource() !== 'scb') return NextResponse.json({ error: 'Hittades inte.' }, { status: 404 })
  const limited = await enforceRateLimit([`scb-contact:${userId}`], 60, 10 * 60 * 1000)
  if (limited) return limited

  const body = await req.json().catch(() => ({})) as { id?: unknown; searchId?: unknown; grant?: unknown }
  const cfarNr = typeof body.id === 'string' && /^scb:\d{1,12}$/.test(body.id) ? Number(body.id.slice(4)) : null
  if (!cfarNr) return NextResponse.json({ error: 'Ogiltigt id.' }, { status: 400 })
  const authorized = contactGrantAllows(body.grant, userId, cfarNr)
    || await searchContainsLead(userId, body.searchId, 'scb', `scb:${cfarNr}`).catch(() => false)
  if (!authorized) {
    logLookup({ result: 'forbidden' })
    return NextResponse.json({ error: 'Kontaktuppgifter kan bara hämtas för företag i en egen sökning. Gör en ny sökning.', reason: 'forbidden' }, { status: 403 })
  }
  // Utan spärrnyckel görs inget SCB-anrop alls
  if (!suppressionKeyConfigured()) {
    console.error('[zoltra] ZOLTRA_SUPPRESSION_KEY saknas eller är för kort – kontaktuppgifter lämnas inte ut')
    return suppressionUnavailable()
  }
  const started = Date.now()
  try {
    const contact = await getWorkplaceContact(cfarNr)
    if (!contact) {
      logLookup({ result: 'unavailable', ms: Date.now() - started })
      await saveSearchContact(userId, body.searchId, 'scb', `scb:${cfarNr}`, { contactStatus: 'unavailable' })
      return NextResponse.json({ contactStatus: 'unavailable' })
    }
    const { name, orgNr, place, street, postNr, phone, email } = contact
    // Spärrade uppgifter i registret: lämnas inte ut och används inte vidare (inte heller för att hitta webbplatsen)
    const registered = await loadSuppressions([['phone', phone.value], ['email', email.value]])
    if (registered.has('phone', phone.value)) Object.assign(phone, SUPPRESSED)
    if (registered.has('email', email.value)) Object.assign(email, SUPPRESSED)
    const scbPhone = phone.status === 'verified' ? phone.value : null

    // Komplettering från företagets egen webbplats (gratis, robots.txt följs). Webbplatsen tas från e-posten som är
    // registrerad hos SCB, annars från företagsnamnet – och godtas bara om sidan styrker företaget (se verifiedWebsite).
    // Spärrade uppgifter fylls aldrig i, och en spärrad e-post ger ingen webbplatssökning alls.
    let website: { value: string | null; status: 'verified' | 'unconfirmed' | 'missing'; source?: 'website'; reason?: string } = { value: null, status: 'missing' }
    let evidence: string | undefined
    if (email.status === 'blocked') website.reason = 'email_blocked'
    else {
      const result = await websiteWithinBudget(() => verifiedWebsite(email.status === 'verified' ? email.value : null, name, orgNr, place, { street, postNr, postOrt: place, phone: scbPhone }),
        Math.min(20_000, ROUTE_BUDGET_MS - (Date.now() - started)))
      if (result.url === null) {
        website.reason = result.reason
        if ('failure' in result) evidence = `website_${result.failure}`
      }
      else {
        evidence = `${result.via}:${result.evidence}`
        website = { value: result.url, status: result.confidence, source: 'website' }
        // Bara från en webbplats med verifierad företagskoppling. Spärrade uppgifter på webbplatsen hoppas över;
        // företagets övriga adresser kan då användas i stället.
        const verified = result.confidence === 'verified'
        const phoneCandidate = verified && (phone.status === 'missing' || phone.status === 'suppressed') ? extractPhone(result.html) : null
        const emailCandidates = verified ? extractEmails(result.html, result.url) : []
        const onSite = await loadSuppressions([['phone', phoneCandidate], ...emailCandidates.map(e => ['email', e] as ['email', string])])
        const sitePhone = phoneCandidate && !onSite.has('phone', phoneCandidate) ? phoneCandidate : null
        // Webbplatsens nummer kan vara huvudkontorets – märks som företagsnivå, aldrig som arbetsställets eget
        if (sitePhone) Object.assign(phone, { value: sitePhone, status: result.confidence, source: 'website', scope: 'company' })
        const siteEmail = bestEmail(emailCandidates.filter(e => !onSite.has('email', e)))
        if (siteEmail && (email.status === 'missing' || email.status === 'suppressed')) Object.assign(email, { value: siteEmail, status: result.confidence, source: 'website', scope: 'company' })
        // En funktionsadress hos SCB (t.ex. faktura@) ersätts av en allmän kontaktadress från den bekräftade webbplatsen.
        // SCB:s adress behålls i registeredValue. En vanlig SCB-adress ersätts aldrig.
        else if (siteEmail && email.source === 'scb' && email.value && emailRole(email.value) === 'function' && emailRole(siteEmail) === 'general') {
          Object.assign(email, { value: siteEmail, status: result.confidence, source: 'website', scope: 'company', registeredValue: email.value })
        }
      }
    }
    logLookup({
      result: 'loaded', ms: Date.now() - started,
      phone: `${phone.status}${phone.source ? `:${phone.source}` : ''}`, email: `${email.status}${email.source ? `:${email.source}` : ''}`,
      website: evidence ?? website.reason ?? 'missing',
    })
    // Sparas i sökhistoriken om sökningen tillhör användaren (spärrade uppgifter är redan tomma)
    await saveSearchContact(userId, body.searchId, 'scb', `scb:${cfarNr}`, { contactStatus: 'loaded', phone, email, website })
    return NextResponse.json({ contactStatus: 'loaded', phone, email, website })
  } catch (err) {
    if (err instanceof SuppressionUnavailableError) {
      logLookup({ result: 'suppression_unavailable', ms: Date.now() - started })
      return suppressionUnavailable()
    }
    const kind = scbErrorKind(err)
    if (err instanceof ScbError) console.error('[zoltra] SCB-fel (kontakt):', { kind, status: err.status, message: err.message, path: err.path })
    else console.error('[zoltra] Kontaktuppgifter kunde inte hämtas:', safeError(err))
    // Tillfälliga fel (för många anrop, serverfel, inget svar) kan prövas igen; övriga fel prövas inte om
    const temporary = !(err instanceof ScbError) || err.temporary
    logLookup({ result: temporary ? 'temporary_error' : 'source_error', kind, ms: Date.now() - started, status: err instanceof ScbError ? err.status : undefined })
    const headers = temporary && err instanceof ScbError && err.retryAfterSec ? { 'Retry-After': String(err.retryAfterSec) } : undefined
    return NextResponse.json(
      { error: 'Kontaktuppgifterna kunde inte hämtas just nu.', reason: temporary ? 'temporary' : 'source_error' },
      { status: temporary ? 503 : 502, headers },
    )
  }
}

const SUPPRESSED = { value: null, status: 'suppressed' as const, source: undefined, scope: undefined }

/** Spärrlistan kan inte kontrolleras: inga kontaktuppgifter lämnas ut eller sparas (tillfälligt fel för klienten). */
function suppressionUnavailable() {
  return NextResponse.json({ error: 'Kontaktuppgifterna kan inte visas just nu. Försök igen senare.', reason: 'temporary' }, { status: 503 })
}

/** En rad per uppslag med orsakskoder och tid – inga namn, nummer, adresser eller organisationsnummer. */
function logLookup(entry: Record<string, string | number | undefined>) {
  console.info('[zoltra] Kontaktuppslag:', entry)
}
