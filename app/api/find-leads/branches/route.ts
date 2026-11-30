import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { enforceRateLimit } from '@/lib/rateLimit'
import { activeLeadSource, LEAD_SOURCE_NOT_CONFIGURED, logLeadSourceNotConfigured } from '@/lib/leads/sources'
import { audienceIndustries, interpretNaringsgrenar, ScbError } from '@/lib/leads/scb'
import { safeError } from '@/lib/log'

// Förhandsvisning: vilka SCB-branscher (SNI) sökorden ger, så att användaren kan välja bort fel innan sökningen.
// Kostar inga krediter. Bara kodtabellen läses (cachas ett dygn på servern).
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in.' }, { status: 401 })
  const source = activeLeadSource()
  if (!source) {
    logLeadSourceNotConfigured()
    return NextResponse.json({ error: LEAD_SOURCE_NOT_CONFIGURED }, { status: 503 })
  }
  if (source !== 'scb') return NextResponse.json({ source: 'google_places', branches: [] })
  const limited = await enforceRateLimit([`branches:${userId}`], 30, 60 * 1000)
  if (limited) return limited

  const q = (req.nextUrl.searchParams.get('q') ?? '').slice(0, 300)
  const audience = req.nextUrl.searchParams.get('audience') ?? ''
  // Bara branschfältet tolkas; målgruppsbeskrivningen ger bara valbara förslag (kontrollerade branschord)
  const terms = q.split(/,| och | eller | & |\/|;/i).map(t => t.trim()).filter(Boolean).slice(0, 5)
  try {
    const suggestions = audience.trim() ? await audienceIndustries(audience) : []
    if (!terms.length) return NextResponse.json({ source: 'scb', branches: [], terms: [], suggestions })
    // terms: hur varje sökord tolkades, så att användaren ser vad som inte blev en bransch före sökningen
    return NextResponse.json({ source: 'scb', ...(await interpretNaringsgrenar(terms)), suggestions })
  } catch (err) {
    if (err instanceof ScbError) console.error('[zoltra] SCB-fel (branscher):', { status: err.status, message: err.message, path: err.path })
    else console.error('[zoltra] Branscher kunde inte hämtas:', safeError(err))
    return NextResponse.json({ error: 'SCB:s företagsregister svarar inte just nu.' }, { status: 503 })
  }
}
