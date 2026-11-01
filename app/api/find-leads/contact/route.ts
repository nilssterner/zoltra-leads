import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { enforceRateLimit } from '@/lib/rateLimit'
import { activeLeadSource } from '@/lib/leads/sources'
import { getWorkplaceContact, ScbError } from '@/lib/leads/scb'
import { safeError } from '@/lib/log'
import { verifiedWebsite, extractEmail, extractPhone } from '@/lib/leads/websiteContact'

// Telefon och e-post för ETT arbetsställe ur SCB:s register, hämtas efter att sökresultatet visats.
// Ingår i den redan betalda sökningen (inga krediter). Spärrar respekteras. Begränsat per konto.
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in.' }, { status: 401 })
  if (activeLeadSource() !== 'scb') return NextResponse.json({ error: 'Hittades inte.' }, { status: 404 })
  const limited = await enforceRateLimit([`scb-contact:${userId}`], 60, 10 * 60 * 1000)
  if (limited) return limited

  const body = await req.json().catch(() => ({})) as { id?: unknown }
  const cfarNr = typeof body.id === 'string' && /^scb:\d{1,12}$/.test(body.id) ? Number(body.id.slice(4)) : null
  if (!cfarNr) return NextResponse.json({ error: 'Ogiltigt id.' }, { status: 400 })
  try {
    const contact = await getWorkplaceContact(cfarNr)
    if (!contact) return NextResponse.json({ contactStatus: 'unavailable' })
    const { name, orgNr, place, phone, email } = contact

    // Komplettering från företagets egen webbplats (gratis, robots.txt följs). Webbplatsen tas från e-posten som är
    // registrerad hos SCB, annars från företagsnamnet – och godtas bara om sidan styrker företaget (se verifiedWebsite).
    // Spärrade uppgifter fylls aldrig i, och en spärrad e-post ger ingen webbplatssökning alls.
    let website: { value: string | null; status: 'verified' | 'unconfirmed' | 'missing'; source?: 'website'; reason?: string } = { value: null, status: 'missing' }
    if (email.status !== 'blocked') {
      const result = await verifiedWebsite(email.status === 'verified' ? email.value : null, name, orgNr, place)
      if (result.url === null) website.reason = result.reason
      else {
        website = { value: result.url, status: result.confidence, source: 'website' }
        // Bara från en webbplats med verifierad företagskoppling
        const sitePhone = phone.status === 'missing' && result.confidence === 'verified' ? extractPhone(result.html) : null
        // Webbplatsens nummer kan vara huvudkontorets – märks som företagsnivå, aldrig som arbetsställets eget
        if (sitePhone) Object.assign(phone, { value: sitePhone, status: result.confidence, source: 'website', scope: 'company' })
        const siteEmail = email.status === 'missing' && result.confidence === 'verified' ? extractEmail(result.html, result.url) : null
        if (siteEmail) Object.assign(email, { value: siteEmail, status: result.confidence, source: 'website', scope: 'company' })
      }
    }
    return NextResponse.json({ contactStatus: 'loaded', phone, email, website })
  } catch (err) {
    if (err instanceof ScbError) console.error('[zoltra] SCB-fel (kontakt):', { status: err.status, message: err.message, path: err.path })
    else console.error('[zoltra] Kontaktuppgifter kunde inte hämtas:', safeError(err))
    return NextResponse.json({ error: 'Kontaktuppgifterna kunde inte hämtas just nu.' }, { status: 503 })
  }
}
