import { isLeadSourceId, sourcePolicy } from '@/lib/leads/sources'
import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { query, queryOne } from '@/lib/db'
import { LeadContact } from '@/lib/db/types'
import { getUserPlan, serviceUnavailable } from '@/lib/usage'
import { loadSuppressions, maskSavedLeads, SuppressionUnavailableError } from '@/lib/leads/suppression'
import { parseSavedContactMeta } from '@/lib/leads/selection'
import { logServerError } from '@/lib/log'

// Spärrade kontaktuppgifter (invändning mot direktmarknadsföring, lib/leads/suppression.ts) döljs i alla svar och
// sparas inte på nytt. Kundens sparade lead, övriga uppgifter och anteckningar ändras inte i databasen.

/** Planen läses från databasen. Returnerar ett nekande svar, eller null om pipelinen ingår. */
async function pipelineCheck(userId: string): Promise<NextResponse | null> {
  const userPlan = await getUserPlan(userId).catch(() => null)
  if (!userPlan) return serviceUnavailable()
  const { plan } = userPlan
  if (!plan.canViewPipeline) {
    return NextResponse.json({ error: `Pipeline-vy ingår inte i ${plan.name}-planen.` }, { status: 402 })
  }
  return null
}

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ leads: [] })

  const denied = await pipelineCheck(userId)
  if (denied) return denied

  const rows = await query<LeadContact>(
    'SELECT * FROM lead_contacts WHERE user_id=$1 ORDER BY updated_at DESC',
    [userId]
  ).catch(() => [] as LeadContact[])
  const { leads, hidden } = await maskSavedLeads(rows)

  return NextResponse.json({ leads, ...(hidden ? { contactsHidden: true } : {}) })
}

export async function POST(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })

  const denied = await pipelineCheck(userId)
  if (denied) return denied

  // Sparade leads innehåller bara uppgifter som användaren eller Google Places har angett
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const text = (key: string, max: number) => (typeof body[key] === 'string' ? (body[key] as string).trim().slice(0, max) : '')
  const lead = {
    name: text('name', 200), email: text('email', 320), company: text('company', 200), notes: text('notes', 2000),
    placeId: text('placeId', 300) || null, website: text('website', 500), phone: text('phone', 50), address: text('address', 300),
    source: isLeadSourceId(body.source) ? body.source : (text('placeId', 300) ? 'google_places' : null),
  }
  // Bransch, storlek och kontaktuppgifternas källa och säkerhet (bara SCB); okända värden sparas inte
  const scb = lead.source === 'scb'
  const details = {
    industry: scb ? text('industry', 200) || null : null,
    sizeClass: scb ? text('sizeClass', 100) || null : null,
    contactMeta: scb ? parseSavedContactMeta(body.contactMeta) : null,
  }
  // Källans policy styr om uppgifterna får sparas (lib/leads/sources.ts)
  if (lead.source && !sourcePolicy(lead.source).store) {
    return NextResponse.json({ error: 'Uppgifter från den här källan kan inte sparas.' }, { status: 403 })
  }
  if (!lead.name) return NextResponse.json({ error: 'Namn krävs' }, { status: 400 })
  if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) {
    return NextResponse.json({ error: 'Ogiltig e-postadress' }, { status: 400 })
  }
  // Spärrade uppgifter sparas inte (t.ex. från en äldre flik med resultat från före spärren). Leadet sparas ändå.
  const suppressed: ('email' | 'phone')[] = []
  try {
    const check = await loadSuppressions([['email', lead.email], ['phone', lead.phone]])
    if (check.has('email', lead.email)) { lead.email = ''; suppressed.push('email') }
    if (check.has('phone', lead.phone)) { lead.phone = ''; suppressed.push('phone') }
    for (const kind of suppressed) if (details.contactMeta) details.contactMeta[kind] = { status: 'suppressed' }
  } catch (err) {
    if (err instanceof SuppressionUnavailableError) return NextResponse.json({ error: 'Leadet kunde inte sparas just nu. Försök igen senare.' }, { status: 503 })
    throw err
  }

  try {
    // Samma plats/arbetsställe sparas bara en gång per användare. Sparas det igen (t.ex. när kontaktuppgifterna
    // hämtats efter att leadet sparades) fylls nya uppgifter i; tomma värden skriver aldrig över sparade.
    const saved = await queryOne<LeadContact>(
      `INSERT INTO lead_contacts (user_id, name, email, company, notes, place_id, website, phone, address, source, industry, size_class, contact_meta, scb_stored_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, CASE WHEN $10 = 'scb' THEN NOW() END)
       ON CONFLICT (user_id, place_id) WHERE place_id IS NOT NULL DO UPDATE SET
         email = COALESCE(NULLIF(EXCLUDED.email, ''), lead_contacts.email),
         phone = COALESCE(NULLIF(EXCLUDED.phone, ''), lead_contacts.phone),
         website = COALESCE(NULLIF(EXCLUDED.website, ''), lead_contacts.website),
         address = COALESCE(NULLIF(EXCLUDED.address, ''), lead_contacts.address),
         industry = COALESCE(EXCLUDED.industry, lead_contacts.industry),
         size_class = COALESCE(EXCLUDED.size_class, lead_contacts.size_class),
         contact_meta = COALESCE(EXCLUDED.contact_meta, lead_contacts.contact_meta),
         -- Första lagringstiden för SCB-uppgifter ändras aldrig vid nytt sparande (lib/leads/scbRetention.ts)
         updated_at = NOW()
       RETURNING *`,
      [userId, lead.name, lead.email, lead.company, lead.notes, lead.placeId, lead.website, lead.phone, lead.address, lead.source,
        details.industry, details.sizeClass, details.contactMeta && JSON.stringify(details.contactMeta)]
    )
    const { leads: [masked], hidden } = await maskSavedLeads(saved ? [saved] : [])
    return NextResponse.json({ lead: masked ?? null, ...(suppressed.length ? { suppressed } : {}), ...(hidden ? { contactsHidden: true } : {}) }, { status: 201 })
  } catch (err) {
    logServerError('/api/leads', err)
    return serviceUnavailable()
  }
}
