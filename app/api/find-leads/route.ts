import { randomUUID } from 'crypto'
import { extractEmailFromWebsite } from '@/lib/leads/websiteContact'
import { safeError } from '@/lib/log'
import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { checkAvailable, reserveUsage, refundUsage, serviceUnavailable, QuotaResult, UserPlan } from '@/lib/usage'
import { clientIp, enforceRateLimit } from '@/lib/rateLimit'
import { acquireInflight, releaseInflight, inflightResponse, reserveDailyCaps, releaseDailyCaps, capExceededResponse, costCaps, CapEntry } from '@/lib/costCaps'
import { getUserId } from '@/lib/db/session'
import { suggestIndustries } from '@/lib/searchSuggestions'
import { isMockMode } from '@/lib/mockMode'
import { logApiCosts, CostEntry } from '@/lib/apiCosts'
import { activeLeadSource, LEAD_SOURCE_NOT_CONFIGURED, logLeadSourceNotConfigured } from '@/lib/leads/sources'
import { maskLeadResults } from '@/lib/leads/suppression'
import { searchLeadsScb } from '@/lib/leads/scbSearch'
import { mockGeocode, mockSearchPlaces, mockRankLeads, mockExtractEmail } from '@/lib/mock/external'

// Max antal leadsökningar per IP respektive konto och tidsfönster
const RATE_LIMIT = 10
const RATE_WINDOW_MS = 10 * 60 * 1000

// Kostnadstak per sökning: högst 5 Places-anrop, högst 40 kandidater till AI-rankningen,
// och upp till 20 företag visas (e-post hämtas bara för dem)
const MAX_PLACES_CALLS = 5
// Låset för pågående sökning går ut automatiskt (t.ex. om processen kraschar)
const INFLIGHT_TTL_S = 180 // SCB-sökningar kan ta upp emot två minuter

// Maximal körtid i serverlös drift (t.ex. Vercel). SCB-sökningen avslutas internt före detta.
export const maxDuration = 120
const EXTERNAL_TIMEOUT_MS = 15_000
const PLACES_PAGE_SIZE = 20
const MAX_RANKED_CANDIDATES = 40
const MAX_RESULTS = 20

interface LeadSearchRequestBody {
  leadIndustry?: string
  leadCriteria?: string
  searchRadiusKm?: number
  searchCity?: string
  companyName?: string
  companyDescription?: string
  productService?: string
  targetAudience?: string
}

interface GeoPoint {
  lat: number
  lng: number
}

interface PlaceResponseItem {
  id?: string
  displayName?: { text?: string }
  formattedAddress?: string
  nationalPhoneNumber?: string
  websiteUri?: string
  rating?: number
  userRatingCount?: number
  googleMapsUri?: string
  location?: { latitude?: number; longitude?: number }
}

interface LeadResult {
  id: string
  name: string
  address: string
  phone: string
  website: string
  email: string | null
  rating: number | null
  reviewCount: number | null
  googleMapsUrl: string
  source: string
  sourceId: 'google_places'
  distanceKm: number | null
  isBestMatch: boolean
  matchReason: string | null
}


// Inga automatiska omförsök: varje anrop ska räknas mot krediter och kostnadstak
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 0, timeout: 60_000 })

function haversineKm(a: GeoPoint, b: GeoPoint) {
  const R = 6371
  const dLat = (b.lat - a.lat) * Math.PI / 180
  const dLng = (b.lng - a.lng) * Math.PI / 180
  const lat1 = a.lat * Math.PI / 180
  const lat2 = b.lat * Math.PI / 180
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.asin(Math.sqrt(h))
}

function splitIndustries(leadIndustry: string): string[] {
  const parts = leadIndustry
    .split(/,| och | eller | & |\/|;/i)
    .map(p => p.trim())
    .filter(Boolean)
  const deduped = Array.from(new Map(parts.map(p => [p.toLowerCase(), p])).values())
  return deduped.slice(0, MAX_PLACES_CALLS)
}

async function searchPlaces(query: string, origin: GeoPoint, radiusKm: number, apiKey: string): Promise<{ places: PlaceResponseItem[]; error: string | null }> {
  const url = 'https://places.googleapis.com/v1/places:searchText'
  const requestBody = {
    textQuery: `${query} företag`,
    languageCode: 'sv',
    pageSize: PLACES_PAGE_SIZE,
    locationBias: {
      circle: {
        center: { latitude: origin.lat, longitude: origin.lng },
        // Places API hard-caps circle radius at 50km even though it's only a soft
        // bias — the real radius enforcement happens in the distance filter below.
        radius: Math.min(radiusKm, 50) * 1000,
      },
    },
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': [
        'places.id',
        'places.displayName',
        'places.formattedAddress',
        'places.nationalPhoneNumber',
        'places.websiteUri',
        'places.rating',
        'places.userRatingCount',
        'places.googleMapsUri',
        'places.location',
      ].join(','),
    },
    body: JSON.stringify(requestBody),
    signal: AbortSignal.timeout(EXTERNAL_TIMEOUT_MS),
  })

  if (!response.ok) {
    const responseText = await response.text()
    console.error('Google Places error:', response.status, (responseText || response.statusText).slice(0, 300))
    return { places: [], error: `Google Places API-fel: ${response.status} ${response.statusText}` }
  }

  const data = await response.json()
  const places: PlaceResponseItem[] = data.places ?? []
  return { places: Array.isArray(places) ? places : [], error: null }
}

async function geocode(address: string, apiKey: string): Promise<GeoPoint | null> {
  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${apiKey}`
  const res = await fetch(url, { signal: AbortSignal.timeout(EXTERNAL_TIMEOUT_MS) }).catch(() => null)
  if (!res?.ok) return null
  const data = await res.json()
  const loc = data?.results?.[0]?.geometry?.location
  if (typeof loc?.lat !== 'number' || typeof loc?.lng !== 'number') return null
  return { lat: loc.lat, lng: loc.lng }
}

const RANKING_MODEL = 'claude-sonnet-4-6'

async function rankLeadsWithClaude(
  candidates: LeadResult[],
  context: { companyName?: string; companyDescription?: string; productService?: string; targetAudience?: string; leadIndustry: string; leadCriteria?: string },
  costs: CostEntry[]
): Promise<{ order: string[]; reasons: Record<string, string> } | null> {
  if (!process.env.ANTHROPIC_API_KEY || candidates.length === 0) return null
  try {
    const list = candidates
      .map(c => `id: ${c.id}\nnamn: ${c.name}\nadress: ${c.address}\navstånd: ${c.distanceKm != null ? `${c.distanceKm.toFixed(1)} km` : 'okänt'}\nbetyg: ${c.rating ?? 'okänt'} (${c.reviewCount ?? 0} omdömen)`)
      .join('\n\n')

    const criteriaBlock = context.leadCriteria?.trim()
      ? `\n- Specifik kundbeskrivning (viktigast att matcha mot): ${context.leadCriteria.trim()}`
      : ''

    const prompt = `Du hjälper ett svenskt B2B-säljbolag att hitta det bästa möjliga säljledet bland lokala företag.

SÄLJANDE FÖRETAG:
- Namn: ${context.companyName || 'Okänt'}
- Vad de gör: ${context.companyDescription || 'Okänt'}
- Målgrupp: ${context.targetAudience || 'Okänt'}
- Sökt bransch: ${context.leadIndustry}${criteriaBlock}

KANDIDATER:
${list}

Välj ut och rangordna de högst ${MAX_RESULTS} kandidater som passar bäst som lead. Om en specifik kundbeskrivning finns ovan väger den TYNGRE än bara branschen — utgå från namn, adress och typ av verksamhet för att bedöma hur troligt det är att varje kandidat matchar den specifika beskrivningen, inte bara den generella branschen. Väg även in rimligt avstånd och gott rykte (betyg/omdömen). Motiveringen får bara bygga på uppgifterna ovan: hitta inte på något om företaget (t.ex. storlek, behov, kunder eller tjänster) som inte framgår av namn, adress, avstånd eller betyg. Använd endast id:n från listan. Returnera ENDAST giltig JSON, inga markdown-block, enligt exakt denna struktur:

{"ranking": [{"id": "...", "reason": "kort motivering, max 15 ord"}], "bestId": "..."}`

    const message = await client.messages.create({
      model: RANKING_MODEL,
      // Räcker för 20 poster med kort motivering; ett avklippt svar kan inte tolkas och vore bortkastat
      max_tokens: 2000,
      messages: [{ role: 'user', content: prompt }],
    }).catch(err => {
      costs.push({ item: `anthropic:${RANKING_MODEL}`, failed: true })
      throw err
    })
    costs.push({ item: `anthropic:${RANKING_MODEL}`, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens })
    if (message.stop_reason === 'max_tokens') console.error('Lead ranking avklippt (max_tokens)')

    const rawText = message.content
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('')
    const cleaned = rawText.replace(/```json|```/g, '').trim()
    const parsed = JSON.parse(cleaned) as { ranking: { id: string; reason: string }[] }

    const reasons: Record<string, string> = {}
    parsed.ranking.forEach(r => { reasons[r.id] = r.reason })
    return { order: parsed.ranking.map(r => r.id), reasons }
  } catch (err) {
    console.error('Lead ranking failed, falling back to heuristic sort:', safeError(err))
    return null
  }
}

export async function POST(req: NextRequest) {
  const limited = await enforceRateLimit([`find-leads:ip:${clientIp(req)}`], RATE_LIMIT, RATE_WINDOW_MS, { leads: [], isMock: false })
  if (limited) return limited

  const userId = await getUserId(req)
  if (!userId) {
    return NextResponse.json(
      { leads: [], error: 'Logga in eller skapa ett konto för att hitta leads.', isMock: false },
      { status: 401 }
    )
  }
  // Ingen källa väljs automatiskt: utan giltig ZOLTRA_LEAD_SOURCE avbryts sökningen innan krediter reserveras
  if (!activeLeadSource()) {
    logLeadSourceNotConfigured()
    return NextResponse.json({ leads: [], error: LEAD_SOURCE_NOT_CONFIGURED, isMock: false }, { status: 503 })
  }
  const userLimited = await enforceRateLimit([`find-leads:user:${userId}`], RATE_LIMIT, RATE_WINDOW_MS, { leads: [], isMock: false })
  if (userLimited) return userLimited

  // Högst en pågående sökning per användare (skyddar mot parallella anrop och dubbelklick)
  const lockKey = `find-leads:${userId}`
  try {
    if (!await acquireInflight(lockKey, INFLIGHT_TTL_S)) return inflightResponse({ leads: [], isMock: false })
  } catch (err) {
    console.error('Lås för leadsökning misslyckades:', err)
    return serviceUnavailable({ leads: [], isMock: false })
  }
  try {
    return await searchLeads(req, userId)
  } finally {
    await releaseInflight(lockKey)
  }
}

async function searchLeads(req: NextRequest, userId: string) {
  const body = await req.json().catch(() => ({})) as LeadSearchRequestBody
  // Källan är redan kontrollerad i POST: scb eller uttryckligen google_places
  if (activeLeadSource() === 'scb') return searchLeadsScb(userId, body)
  // Branscher kan utelämnas: då härleds de från företagsprofilens målgrupp
  const leadIndustry = body.leadIndustry?.trim() || suggestIndustries(body.targetAudience)
  const searchCity = body.searchCity?.trim()
  const radiusKm = Math.min(Math.max(body.searchRadiusKm || 25, 1), 9999)
  const radiusLabel = radiusKm >= 9999 ? '100+ km' : `${radiusKm} km`

  if (!leadIndustry) {
    return NextResponse.json({ leads: [], error: 'Ange vilka kunder du vill nå eller vilka branscher du vill söka efter.', isMock: false }, { status: 400 })
  }
  if (!searchCity) {
    return NextResponse.json(
      { leads: [], error: 'Ange i vilken stad du vill hitta kunder.', isMock: false },
      { status: 400 }
    )
  }

  // Lokalt testläge: Google, AI-rankning och webbplatser ersätts med testdata (aldrig i produktion)
  const mock = isMockMode()
  const apiKey = mock ? 'testläge' : process.env.GOOGLE_PLACES_API_KEY
  if (!apiKey) {
    return NextResponse.json({ leads: [], error: 'Google Places API-nyckel saknas.', isMock: false }, { status: 400 })
  }

  // ── Krediter: kontrolleras innan något externt anrop görs ──────────────────
  let userPlan: UserPlan
  try {
    const available = await checkAvailable(userId, 'leadSearch')
    if (!available.ok) return NextResponse.json({ leads: [], error: available.error, isMock: false }, { status: 402 })
    userPlan = available.userPlan
  } catch (err) {
    console.error('Kreditkontroll misslyckades:', err)
    return serviceUnavailable({ leads: [], isMock: false })
  }

  // ── Kostnadstak: alla externa anrop för sökningen reserveras atomärt innan något görs ──
  const industries = splitIndustries(leadIndustry)
  const caps = costCaps()
  const capEntries: CapEntry[] = [
    { key: `user:${userId}:lead-searches`, units: 1, cap: caps.userLeadSearchesPerDay, scope: 'user' },
    { key: 'global:places', units: 1 + industries.length, cap: caps.placesCallsPerDay, scope: 'global' },
    { key: 'global:ai', units: 1, cap: caps.aiCallsPerDay, scope: 'global' },
  ]
  try {
    const exceeded = await reserveDailyCaps(capEntries)
    if (exceeded) return capExceededResponse(exceeded, 'leadsökningar', { leads: [], isMock: false })
  } catch (err) {
    console.error('Kostnadstak kunde inte kontrolleras:', err)
    return serviceUnavailable({ leads: [], isMock: false })
  }
  // Geokodningen är redan gjord när detta anropas; övriga anrop blev aldrig av
  const releaseUnusedCaps = () => releaseDailyCaps([
    { key: `user:${userId}:lead-searches`, units: 1 },
    { key: 'global:places', units: industries.length },
    { key: 'global:ai', units: 1 },
  ])

  // Alla externa anrop i den här sökningen loggas tillsammans (mock märks som mock och kostar 0)
  const costs: CostEntry[] = [{ item: 'google:geocoding' }]
  const logCosts = () => logApiCosts('leadSearch', costs, { requestId: randomUUID(), userId })

  // En okänd stad kostar inga krediter
  const origin = mock ? await mockGeocode() : await geocode(searchCity, apiKey)
  if (!origin) {
    await logCosts()
    await releaseUnusedCaps()
    return NextResponse.json(
      { leads: [], error: `Kunde inte hitta staden "${searchCity}". Kontrollera stavningen.`, isMock: false },
      { status: 400 }
    )
  }

  // ── Reservera 10 krediter och en sökning atomärt före de kostsamma anropen ──
  let reserved: QuotaResult
  try {
    reserved = await reserveUsage(userId, 'leadSearch', userPlan)
  } catch (err) {
    console.error('Kreditreservation misslyckades:', err)
    await logCosts()
    await releaseUnusedCaps()
    return serviceUnavailable({ leads: [], isMock: false })
  }
  if (!reserved.ok) {
    await logCosts()
    await releaseUnusedCaps()
    return NextResponse.json({ leads: [], error: reserved.error, isMock: false }, { status: 402 })
  }
  const { reservation, quota } = reserved

  // Krediterna dras för genomförda sökningar (även utan träffar) och återförs vid tekniska fel
  let succeeded = false
  try {
    // A free-text query treats commas/"och" as one combined phrase ("restaurang,
    // snabbmat och cafe företag" only matches places that are literally all three
    // at once, e.g. highway service stops) instead of "any of these categories".
    // So each category gets its own search (max 5), and results are merged + deduped.
    costs.push({ item: 'google:places-text-search', calls: industries.length })
    const resultsPerIndustry = await Promise.all(
      industries.map(term => (mock ? mockSearchPlaces(`${term} företag`, origin) : searchPlaces(term, origin, radiusKm, apiKey)))
    )

    if (resultsPerIndustry.every(r => r.error)) {
      return NextResponse.json(
        { leads: [], error: resultsPerIndustry[0].error, isMock: false },
        { status: 502 }
      )
    }

    const places = Array.from(
      new Map(
        resultsPerIndustry
          .flatMap(r => r.places)
          .map(place => [place.id || place.googleMapsUri || place.displayName?.text, place])
      ).values()
    )

    let leads: LeadResult[] = places
      .map(place => {
        const loc = place.location
        const distanceKm = typeof loc?.latitude === 'number' && typeof loc?.longitude === 'number'
          ? haversineKm(origin, { lat: loc.latitude, lng: loc.longitude })
          : null
        return {
          id: place.id || place.googleMapsUri || place.displayName?.text || 'unknown',
          name: place.displayName?.text || 'Okänt företag',
          address: place.formattedAddress || '',
          phone: place.nationalPhoneNumber || '',
          website: place.websiteUri || '',
          email: null,
          rating: typeof place.rating === 'number' ? place.rating : null,
          reviewCount: typeof place.userRatingCount === 'number' ? place.userRatingCount : null,
          googleMapsUrl: place.googleMapsUri || '',
          source: 'Google Places',
          sourceId: 'google_places' as const,
          distanceKm,
          isBestMatch: false,
          matchReason: null,
        }
      })
      // Defensive backstop: never show a lead we can confirm is outside the chosen radius.
      .filter(l => l.distanceKm == null || l.distanceKm <= radiusKm)
      // Närmast först; bara de närmaste kandidaterna går vidare till AI-rankningen
      .sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity))
      .slice(0, MAX_RANKED_CANDIDATES)

    if (leads.length === 0) {
      succeeded = true
      return NextResponse.json({ leads: [], message: `Inga företag hittades inom ${radiusLabel} från ${searchCity}.`, isMock: false, quota })
    }

    if (mock) costs.push({ item: `anthropic:${RANKING_MODEL}` })
    const ranking = mock ? await mockRankLeads(leads) : await rankLeadsWithClaude(leads, {
      companyName: body.companyName,
      companyDescription: body.companyDescription,
      productService: body.productService,
      targetAudience: body.targetAudience,
      leadIndustry,
      leadCriteria: body.leadCriteria,
    }, costs)

    if (ranking) {
      const byId = new Map(leads.map(l => [l.id, l]))
      const ordered = ranking.order.map(id => byId.get(id)).filter((l): l is LeadResult => Boolean(l))
      const remaining = leads.filter(l => !ranking.order.includes(l.id))
      leads = [...ordered, ...remaining]
      leads.forEach(l => { l.matchReason = ranking.reasons[l.id] || null })
    } else {
      leads.sort((a, b) => {
        const scoreA = (a.rating || 0) * Math.log((a.reviewCount || 0) + 2) - (a.distanceKm || 0) * 0.05
        const scoreB = (b.rating || 0) * Math.log((b.reviewCount || 0) + 2) - (b.distanceKm || 0) * 0.05
        return scoreB - scoreA
      })
    }

    leads = leads.slice(0, MAX_RESULTS)
    const websites = leads.filter(l => l.website).length
    if (websites) costs.push({ item: 'web:email-lookup', calls: websites })
    await Promise.all(leads.map(async lead => {
      if (lead.website) lead.email = mock ? await mockExtractEmail(lead.website) : await extractEmailFromWebsite(lead.website)
    }))
    // Spärrade kontaktuppgifter (invändning mot direktmarknadsföring) lämnas inte ut. Kan spärrlistan inte
    // kontrolleras visas företagen utan telefon och e-post (lib/leads/suppression.ts).
    leads = (await maskLeadResults(leads)).leads
    if (leads.length > 0) leads[0].isBestMatch = true

    succeeded = true
    return NextResponse.json({
      leads,
      message: `Hittade ${leads.length} företag inom ${radiusLabel}`,
      isMock: false,
      quota,
    })
  } catch (error) {
    console.error('Lead search error:', safeError(error))
    return NextResponse.json({ leads: [], error: 'Kunde inte hämta leaddata just nu.', isMock: false }, { status: 500 })
  } finally {
    if (!succeeded) await refundUsage(reservation)
    await logCosts()
  }
}
