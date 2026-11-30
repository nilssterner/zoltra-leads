import { NextResponse } from 'next/server'
import type { Reservation } from '@/lib/usage'
import { checkAvailable, reserveUsage, refundUsage, getUserQuota, serviceUnavailable } from '@/lib/usage'
import { hasMultiplePlaces, MULTIPLE_CITIES_ERROR } from '@/lib/searchSuggestions'
import { randomUUID } from 'crypto'
import { findKommun, findNaringsgrenar, interpretNaringsgrenar, resolveNaringsgrenar, registerUpdatedAt, searchScbWorkplaces, ScbError, scbUsesMock, scbErrorKind, runWithScbDeadline } from '@/lib/leads/scb'
import { callCounter, logApiCosts, costMode } from '@/lib/apiCosts'
import { saveLeadSearch } from '@/lib/leadSearches'
import { issueContactGrant } from '@/lib/leads/contactGrant'
import { parseSizeFilter, parseSizeSort, sizeFilterLabel, type SizeFilter } from '@/lib/leads/scbSize'

// Leadsökning mot SCB:s företagsregister med samma kreditregler som Google Places-sökningen:
// 10 krediter dras bara när en sökning faktiskt genomförs och återförs vid tekniska fel.
// Rate limiting, lås och inloggning hanteras av /api/find-leads innan detta anropas.

interface Body { leadIndustry?: string; searchCity?: string; targetAudience?: string; sniCodes?: unknown; searchRadiusKm?: number; sizeClass?: unknown; sizeSort?: unknown }

// Hela sökningen avslutas här, före maxDuration i /api/find-leads (120 s). Annars kan plattformen (t.ex. Vercel)
// avbryta anropet innan krediterna återförts. ZOLTRA_SCB_SEARCH_DEADLINE_MS används bara i tester.
const SEARCH_DEADLINE_MS = 100_000
const searchDeadlineMs = () => Number(process.env.ZOLTRA_SCB_SEARCH_DEADLINE_MS) || SEARCH_DEADLINE_MS

export class SearchTimeoutError extends Error {}

/** Väntar på arbetet högst ms millisekunder; annars SearchTimeoutError. */
export function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  if (ms <= 0) return Promise.reject(new SearchTimeoutError())
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new SearchTimeoutError()), ms) })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Meddelandet efter en genomförd sökning. Ett begränsat urval (rad- eller tidsgräns) sägs alltid tydligt, och
 * få eller inga träffar beskrivs då aldrig som att inga sådana företag finns i registret.
 */
export function searchMessage(count: number, area: string, size: SizeFilter, truncated: boolean): string {
  const sizeText = size === 'all' ? '' : ` med ${sizeFilterLabel(size)}`
  const limited = 'Urvalet är begränsat: SCB:s lista var för stor för att läsas helt, så resultatet kommer bara från en del av registret.'
  if (count) {
    const found = `Hittade ${count} arbetsställen${sizeText} i ${area}.`
    if (!truncated) return found
    return `${found} ${limited} Det kan finnas fler${size === 'all' ? '' : ' i vald storlek'} – prova en smalare bransch eller färre kommuner.`
  }
  if (truncated) {
    return `Inga arbetsställen${sizeText} hittades i den del av registret som hann läsas för ${area}. ${limited} `
      + `Det kan finnas sådana arbetsställen – prova ${size === 'all' ? '' : 'Alla storlekar, '}en smalare bransch eller färre kommuner.`
  }
  return size === 'all'
    ? `Inga arbetsställen hittades i ${area} för vald bransch.`
    : `Inga arbetsställen${sizeText} hittades i ${area} för vald bransch. Prova Alla storlekar.`
}

const fail = (error: string, status: number) => NextResponse.json({ leads: [], error, isMock: false }, { status })

/** SCB:s 429 eller Zoltras egen kö (som också väntar ut SCB:s paus) */
const isRateLimited = (err: unknown) => ['rate_limited', 'throttled'].includes(scbErrorKind(err)) && (err as ScbError).status === 429

/**
 * refunded: false när en reservation fanns men inte kunde återföras – då lovas inget om krediterna.
 * Utan reservation (fel före reservationen) har inget dragits.
 */
function scbUnavailable(err: unknown, refunded = true) {
  // Säker felinformation: status, feltyp, Retry-After, sökväg (koder, ingen nyckel; organisationsnummer tas bort) och SCB:s felbesked
  if (err instanceof ScbError) {
    console.error('[zoltra] SCB-fel:', { status: err.status, kind: scbErrorKind(err), retryAfterSec: err.retryAfterSec, message: err.message,
      path: err.path.replace(/\/juridiskaenheter\/[^/?]+/, '/juridiskaenheter/*'), detail: err.detail })
  } else console.error('[zoltra] SCB-sökning misslyckades:', err)
  if (isRateLimited(err)) {
    if (!refunded) console.error('[zoltra] SCB begränsade anropen: krediterna kunde inte återföras')
    return fail(refunded
      ? 'SCB begränsar antalet anrop just nu. Försök igen senare. Inga krediter eller leadsökningar har dragits.'
      : 'SCB begränsar antalet anrop just nu. Försök igen senare. Krediterna kunde inte återföras automatiskt. Kontakta oss så rättar vi det.', 503)
  }
  return fail('SCB:s företagsregister svarar inte just nu. Försök igen om en stund.', 503)
}

/**
 * 0 resultat: krediterna och leadsökningen återförs (exakt en gång – anroparen har redan markerat reservationen som hanterad).
 * Ingen sökhistorik och ingen behörighet för kontaktuppslag. Återföringen nämns bara om databasen bekräftat den.
 */
async function emptyResult(userId: string, reservation: Reservation, message: string, extra: Record<string, unknown>): Promise<NextResponse> {
  const refunded = await refundUsage(reservation)
  if (!refunded) {
    console.error('[zoltra] Tom SCB-sökning: krediterna kunde inte återföras', { userId })
    return NextResponse.json({
      leads: [], isMock: false, source: 'scb', ...extra, refunded: false, searchId: null, contactGrant: null,
      message: `${message} Krediterna för sökningen kunde inte återföras automatiskt. Kontakta oss så rättar vi det.`,
    })
  }
  // Saldot efter återföringen; kan det inte läsas skickas inget saldo (gränssnittet behåller det tidigare, som är oförändrat)
  const quota = await getUserQuota(userId).catch(() => null)
  return NextResponse.json({
    leads: [], isMock: false, source: 'scb', ...extra, refunded: true, searchId: null, contactGrant: null,
    ...(quota ? { quota } : {}),
    message: `${message} Inga krediter eller leadsökningar har förbrukats.`,
  })
}

export async function searchLeadsScb(userId: string, body: Body): Promise<NextResponse> {
  // Antal SCB-anrop i sökningen räknas och loggas (SCB tar ingen avgift)
  const counter = { calls: 0 }
  return callCounter.run(counter, async () => {
    try {
      // Sökningens tidsgräns styr om ett nytt försök efter 429 från SCB ryms
      return await runWithScbDeadline(Date.now() + searchDeadlineMs(), () => search(userId, body))
    } finally {
      // Riktiga SCB-anrop märks inte som mock även om Google/Claude är mockade
      const mode = scbUsesMock() ? 'mock' : costMode() === 'mock' ? 'live_test' : costMode()
      if (counter.calls) await logApiCosts('leadSearch', [{ item: 'scb:api', calls: counter.calls }], { requestId: randomUUID(), userId, mode })
    }
  })
}

async function search(userId: string, body: Body): Promise<NextResponse> {
  const deadlineAt = Date.now() + searchDeadlineMs()
  // Bara branscherna i branschfältet söks; målgruppsbeskrivningen används aldrig som sökord
  const terms = (body.leadIndustry?.trim() ?? '')
    .split(/,| och | eller | & |\/|;/i).map(t => t.trim()).filter(Boolean).slice(0, 5)
  const city = body.searchCity?.trim()
  const size = parseSizeFilter(body.sizeClass)
  const sort = parseSizeSort(body.sizeSort)
  if (!terms.length) return fail('Ange vilka branscher du vill söka efter.', 400)
  if (!city) return fail('Ange i vilken stad du vill hitta kunder.', 400)
  if (hasMultiplePlaces(city)) return fail(MULTIPLE_CITIES_ERROR, 400)

  try {
    const available = await checkAvailable(userId, 'leadSearch')
    if (!available.ok) return fail(available.error, 402)
  } catch (err) {
    console.error('Kreditkontroll misslyckades:', err)
    return serviceUnavailable({ leads: [], isMock: false })
  }

  // Okänd kommun eller bransch kostar inga krediter
  let kommun: Awaited<ReturnType<typeof findKommun>>
  let sni: Awaited<ReturnType<typeof findNaringsgrenar>>
  try {
    kommun = await findKommun(city)
    if (!kommun) return fail(`Kunde inte hitta kommunen "${city}". Kontrollera stavningen.`, 400)
    // Användarens valda branscher (kontrollerade mot SCB:s kodtabell) går före matchningen av sökorden
    const chosen = await resolveNaringsgrenar(body.sniCodes)
    // Utan eget val används bara de förvalda koderna, inte fritextförslagen
    const interpreted = Array.isArray(body.sniCodes) && body.sniCodes.length ? null : await interpretNaringsgrenar(terms)
    sni = interpreted ? interpreted.branches.filter(b => !b.optional).map(({ kod, namn }) => ({ kod, namn })) : chosen
    if (!sni.length) {
      // Stavningsförslag används aldrig automatiskt, bara som tips
      const typo = interpreted?.terms.find(t => t.suggestions?.length)
      return fail(typo
        ? `Hittade ingen bransch i SCB:s register som matchar. Menade du "${typo.suggestions!.join('" eller "')}"? Ändra sökordet och försök igen.`
        : 'Hittade ingen bransch i SCB:s register som matchar. Prova ett annat ord, t.ex. "restaurang".', 400)
    }
  } catch (err) {
    return scbUnavailable(err)
  }

  let reserved: Awaited<ReturnType<typeof reserveUsage>>
  try {
    reserved = await reserveUsage(userId, 'leadSearch')
  } catch (err) {
    console.error('Kreditreservation misslyckades:', err)
    return serviceUnavailable({ leads: [], isMock: false })
  }
  if (!reserved.ok) return fail(reserved.error, 402)

  // Reservationen är slutligt hanterad (debiterad eller redan återförd): finally återför bara när den inte är det,
  // så högst en återföring görs per anrop
  let settled = false
  try {
    // Radien används för närliggande kommuner ("100+ km" räknas som 150 km)
    const radius = Math.min(Math.max(Number(body.searchRadiusKm) || 0, 0), 150)
    const { leads, truncated, kommuner = [], updatedAt } = await withDeadline(
      searchScbWorkplaces(kommun, sni, radius, size, sort).then(async r => ({ ...r, updatedAt: await registerUpdatedAt() })),
      deadlineAt - Date.now()
    )
    const others = kommuner.slice(1).map(k => k.namn)
    const area = others.length ? `${kommun.namn} och närliggande kommuner (${others.join(', ')})` : `${kommun.namn} kommun`
    settled = true
    const message = searchMessage(leads.length, area, size, truncated)
    if (!leads.length) return await emptyResult(userId, reserved.reservation, message, { sourceUpdatedAt: updatedAt, branches: sni, sizeClass: size, truncated })
    // Sökhistorik (om källans policy tillåter lagring) – ett fel här påverkar inte sökningen
    const searchId = await saveLeadSearch(userId, 'scb', {
      leadIndustry: terms.join(', '), searchCity: city, searchRadiusKm: radius, branches: sni.map(({ kod, namn }) => ({ kod, namn })),
      sizeClass: size, sizeSort: sort, truncated,
    }, message, leads)
    // Behörighet för kontaktuppslagen, oberoende av sökhistoriken
    const contactGrant = issueContactGrant(userId, leads.map(l => l.id))
    return NextResponse.json({ leads, message, isMock: false, quota: reserved.quota, source: 'scb', sourceUpdatedAt: updatedAt, branches: sni, searchId, contactGrant, sizeClass: size, sizeSort: sort, truncated })
  } catch (err) {
    if (err instanceof SearchTimeoutError) {
      console.error('[zoltra] SCB-sökningen avbröts efter tidsgränsen', { radius: body.searchRadiusKm, branscher: sni.length })
      // Återförs här, innan beskedet, och beskedet följer databasens bekräftelse
      settled = true
      if (await refundUsage(reserved.reservation)) {
        return fail('Sökningen tog för lång tid och avbröts. Inga krediter eller leadsökningar har förbrukats. Prova en mindre radie eller färre branscher.', 504)
      }
      console.error('[zoltra] SCB-sökningen avbröts: krediterna kunde inte återföras', { userId })
      return fail('Sökningen tog för lång tid och avbröts. Krediterna kunde inte återföras automatiskt. Kontakta oss så rättar vi det.', 504)
    }
    if (isRateLimited(err)) {
      // Återförs före beskedet, så att beskedet om krediterna följer databasens bekräftelse
      settled = true
      return scbUnavailable(err, await refundUsage(reserved.reservation))
    }
    return scbUnavailable(err)
  } finally {
    if (!settled) await refundUsage(reserved.reservation)
  }
}
