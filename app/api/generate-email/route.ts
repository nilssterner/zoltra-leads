import { randomUUID } from 'crypto'
import { safeError } from '@/lib/log'
import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import { buildSalesEmailPrompt, EMAIL_ANGLES, RECIPIENT_PLACEHOLDER, withRecipient } from '@/lib/buildSalesEmailPrompt'
import { isMissingCompanyName } from '@/lib/leads/companyName'
import { FormData, GenerateResponse, normalizeEmailSettings } from '@/lib/types'
import { clientIp, enforceRateLimit } from '@/lib/rateLimit'
import { acquireInflight, releaseInflight, inflightResponse, reserveDailyCaps, releaseDailyCaps, capExceededResponse, costCaps, CapEntry } from '@/lib/costCaps'
import { getUserId } from '@/lib/db/session'
import { saveGeneration } from '@/lib/history'
import { isMockMode } from '@/lib/mockMode'
import { logApiCosts } from '@/lib/apiCosts'
import { activeLeadSource, sourcePolicy } from '@/lib/leads/sources'
import { mockEmailResult } from '@/lib/mock/external'
import { reserveUsage, refundUsage, serviceUnavailable, QuotaResult } from '@/lib/usage'
import { anthropicKeyConfigured } from '@/lib/anthropicKey'
import { scbDraftDenial, SCB_DRAFT_BLOCKED_ERROR, SCB_DRAFT_UNKNOWN_ERROR } from '@/lib/leads/emailDraftGuard'

interface GenerateRequestBody extends FormData {
  leadContext?: string
  /** Ämnesrader från föregående förslag när användaren begär 3 nya */
  previousSubjects?: unknown
  /** Källan för leadkontexten (lib/leads/sources.ts) */
  leadSource?: unknown
  /** Valt lead ("scb:<cfarNr>" för SCB) med sökningens id och behörighet – kontrolleras mot SCB:s spärr på servern */
  leadId?: unknown
  searchId?: unknown
  contactGrant?: unknown
}

// Max antal AI-genereringar per IP och tidsfönster
const RATE_LIMIT = 20
const RATE_WINDOW_MS = 10 * 60 * 1000
// Maximal körtid i serverlös drift; AI-anropet har 60 s tidsgräns
export const maxDuration = 90

// Låset för pågående generering går ut automatiskt (t.ex. om processen kraschar)
const INFLIGHT_TTL_S = 90

function validateInput(data: FormData): string | null {
  if (!data.companyName?.trim()) return 'Företagsnamn saknas.'
  if (!data.companyDescription?.trim()) return 'Beskriv vad du säljer.'
  if (!data.prospectName?.trim()) return 'Kundens företagsnamn saknas.'
  return null
}

/**
 * Tolkar AI-svaret: kräver 3 förslag med ämnesrad och text, och att förslagen skiljer sig åt.
 * Titlarna sätts här (svenska, fasta vinklar) och subjectLines härleds från förslagen.
 * Returnerar null om svaret inte uppfyller kraven.
 */
function parseResult(value: unknown): GenerateResponse | null {
  const r = value as { customerAnalysis?: unknown; emails?: unknown; linkedinMessage?: unknown; followUpEmail?: unknown } | null
  const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
  if (!r || !isText(r.customerAnalysis) || !isText(r.linkedinMessage) || !isText(r.followUpEmail)) return null
  if (!Array.isArray(r.emails) || r.emails.length < EMAIL_ANGLES.length) return null

  const emails = r.emails.slice(0, EMAIL_ANGLES.length).map((e: { subject?: unknown; body?: unknown }, i) =>
    e && isText(e.subject) && isText(e.body)
      ? { title: EMAIL_ANGLES[i].title, subject: e.subject.trim(), body: e.body.trim() }
      : null
  )
  if (emails.some(e => !e)) return null
  const valid = emails as GenerateResponse['emails']

  const distinct = (values: string[]) => new Set(values.map(v => v.toLowerCase())).size === values.length
  if (!distinct(valid.map(e => e.subject)) || !distinct(valid.map(e => e.body))) return null

  return {
    customerAnalysis: r.customerAnalysis,
    emails: valid,
    subjectLines: valid.map(e => e.subject),
    linkedinMessage: r.linkedinMessage,
    followUpEmail: r.followUpEmail,
  }
}

const EMAIL_MODEL = 'claude-sonnet-4-6'

async function generateWithClaude(prompt: string, userId: string): Promise<string> {
  const context = { requestId: randomUUID(), userId }
  // Skapas vid anropet så att nyckeln läses från den körande miljön.
  // Inga automatiska omförsök: varje anrop ska räknas mot krediter och kostnadstak
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 0, timeout: 60_000 })
  const message = await client.messages.create({
    model: EMAIL_MODEL,
    max_tokens: 3000,
    messages: [{ role: 'user', content: prompt }],
  }).catch(async err => {
    await logApiCosts('emailGeneration', [{ item: `anthropic:${EMAIL_MODEL}`, failed: true }], context)
    throw err
  })
  await logApiCosts('emailGeneration', [{
    item: `anthropic:${EMAIL_MODEL}`, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens,
  }], context)
  // Ett avklippt svar går inte att tolka; krediten återförs då av anroparen
  if (message.stop_reason === 'max_tokens') console.error('Mejlförslag avklippt (max_tokens)')
  return message.content
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('')
}

/**
 * SCB-läget (allt utom uttryckligen google_places, även okonfigurerad källa): inga uppgifter om mottagaren till AI:n.
 * Klientens leadSource, leadContext och tidigare ämnesrader ignoreras (ämnesraderna kan innehålla namn, adresser eller
 * SNI-text från äldre förslag), och namn, webbplats, e-post och bransch från leadet ersätts: namnet med platshållaren
 * (sätts in efter svaret), branschen med användarens eget sökord.
 */
function aiInput(form: FormData, body: GenerateRequestBody, previousSubjects: string[]) {
  if (activeLeadSource() === 'google_places') {
    return {
      aiForm: form, previousSubjects, recipient: null,
      // Leadkontext från en källa vars policy inte tillåter extern AI skickas inte vidare
      leadContext: body.leadContext && sourcePolicy(body.leadSource).ai ? body.leadContext : undefined,
    }
  }
  const name = form.prospectName.trim()
  const recipient = isMissingCompanyName(name) ? null : name
  return {
    aiForm: {
      ...form, prospectName: recipient ? RECIPIENT_PLACEHOLDER : form.prospectName,
      prospectEmail: '', prospectWebsite: '', prospectIndustry: typeof form.leadIndustry === 'string' ? form.leadIndustry : '',
    },
    previousSubjects: [] as string[],
    leadContext: undefined,
    recipient,
  }
}

/** Sätter in mottagarens namn i alla texter i svaret. Null om någon platshållare inte kunde sättas in. */
function insertRecipient(result: GenerateResponse, name: string, english: boolean): GenerateResponse | null {
  let failed = false
  const fill = (text: string) => withRecipient(text, name, english) ?? (failed = true, text)
  const emails = result.emails.map(e => ({ ...e, subject: fill(e.subject), body: fill(e.body) }))
  const filled = {
    customerAnalysis: fill(result.customerAnalysis), emails, subjectLines: emails.map(e => e.subject),
    linkedinMessage: fill(result.linkedinMessage), followUpEmail: fill(result.followUpEmail),
  }
  return failed ? null : filled
}

function previousSubjectsFrom(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((s): s is string => typeof s === 'string').slice(0, 9) : []
}

export async function POST(req: NextRequest) {
  const limited = await enforceRateLimit([`generate-email:ip:${clientIp(req)}`], RATE_LIMIT, RATE_WINDOW_MS)
  if (limited) return limited

  const userId = await getUserId(req)
  if (!userId) {
    return NextResponse.json({ error: 'Logga in eller skapa ett konto för att skapa mailförslag.' }, { status: 401 })
  }
  const userLimited = await enforceRateLimit([`generate-email:user:${userId}`], RATE_LIMIT, RATE_WINDOW_MS)
  if (userLimited) return userLimited

  // Högst en pågående generering per användare (skyddar mot parallella anrop och dubbelklick)
  const lockKey = `generate-email:${userId}`
  try {
    if (!await acquireInflight(lockKey, INFLIGHT_TTL_S)) return inflightResponse()
  } catch (err) {
    console.error('Lås för generering misslyckades:', err)
    return serviceUnavailable()
  }
  try {
    return await generate(req, userId)
  } finally {
    await releaseInflight(lockKey)
  }
}

async function generate(req: NextRequest, userId: string) {
  const body = await req.json().catch(() => ({})) as GenerateRequestBody
  const validationError = validateInput(body)
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 })
  }

  // Saknad AI-nyckel: tydligt fel innan kostnadstak och krediter reserveras (värdet loggas aldrig)
  if (!isMockMode() && !anthropicKeyConfigured()) {
    console.error('[zoltra] ANTHROPIC_API_KEY saknas eller är tom i denna driftsättning')
    return NextResponse.json({ error: 'AI-tjänsten är inte konfigurerad just nu. Inga krediter har dragits.' }, { status: 503 })
  }

  // SCB:s e-postspärr kontrolleras på servern innan något reserveras (lib/leads/emailDraftGuard.ts). Klientens
  // spärrstatus används aldrig; spärrat eller okänt SCB-lead ger inget förslag och drar inga krediter.
  const denial = await scbDraftDenial(userId, { leadId: body.leadId, searchId: body.searchId, contactGrant: body.contactGrant, prospectName: body.prospectName })
  if (denial) {
    console.info('[zoltra] Mejlförslag stoppat av SCB-spärr:', { reason: denial })
    return NextResponse.json(
      { error: denial === 'blocked' ? SCB_DRAFT_BLOCKED_ERROR : SCB_DRAFT_UNKNOWN_ERROR, reason: denial === 'blocked' ? 'scb_email_blocked' : 'scb_email_unknown' },
      { status: 403 },
    )
  }

  // ── Kostnadstak: reserveras atomärt före AI-anropet ──
  const caps = costCaps()
  const capEntries: CapEntry[] = [
    { key: `user:${userId}:ai`, units: 1, cap: caps.userAiCallsPerDay, scope: 'user' },
    { key: 'global:ai', units: 1, cap: caps.aiCallsPerDay, scope: 'global' },
  ]
  try {
    const exceeded = await reserveDailyCaps(capEntries)
    if (exceeded) return capExceededResponse(exceeded, 'mejlförslag')
  } catch (err) {
    console.error('Kostnadstak kunde inte kontrolleras:', err)
    return serviceUnavailable()
  }

  // ── Krediter: 1 kredit per AI-anrop (3 förslag), reserveras före anropet och återförs vid tekniska fel ──
  let consumed: QuotaResult
  try {
    consumed = await reserveUsage(userId, 'emailGeneration')
  } catch (err) {
    console.error('Kreditreservation misslyckades:', err)
    await releaseDailyCaps(capEntries)
    return serviceUnavailable()
  }
  if (!consumed.ok) {
    await releaseDailyCaps(capEntries)
    return NextResponse.json({ error: consumed.error }, { status: 402 })
  }
  const { reservation, quota } = consumed

  let succeeded = false
  try {
    // Ton, längd och språk valideras på servern – okända värden ersätts med standardvärden
    const form: FormData = { ...body, ...normalizeEmailSettings(body) }
    const { aiForm, previousSubjects, leadContext, recipient } = aiInput(form, body, previousSubjectsFrom(body.previousSubjects))

    // Lokalt testläge: testdata i stället för Claude (valideras på samma sätt som ett riktigt svar)
    // Alla tre förslagen tas fram i ett och samma AI-anrop
    let rawText: string
    if (isMockMode()) {
      rawText = JSON.stringify(mockEmailResult(aiForm, previousSubjects))
      await logApiCosts('emailGeneration', [{ item: `anthropic:${EMAIL_MODEL}` }], { requestId: randomUUID(), userId })
    } else {
      rawText = await generateWithClaude(buildSalesEmailPrompt(aiForm, leadContext, previousSubjects), userId)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(rawText.replace(/```json|```/g, '').trim())
    } catch (parseErr) {
      // AI-svaret loggas inte (kan innehålla kunduppgifter) – bara längd och feltyp
      console.error('JSON parse failed:', { length: rawText.length, error: safeError(parseErr) })
    }
    const parsedResult = parseResult(parsed)
    // SCB-läget: mottagarens namn sätts in först här, efter AI-svaret
    const result = parsedResult && recipient ? insertRecipient(parsedResult, recipient, form.language === 'Engelska') : parsedResult
    if (!result) {
      return NextResponse.json({ error: 'Kunde inte tolka AI-svaret. Försök igen.' }, { status: 500 })
    }

    succeeded = true
    // Sparas i användarens historik (gratis). Misslyckas sparandet gäller genereringen ändå.
    // SCB-läget med mottagaruppgifter: posten räknas som SCB-uppgifter och raderas efter lagringstiden
    const scbData = activeLeadSource() !== 'google_places'
      && [form.prospectName, form.prospectEmail, form.prospectWebsite, form.prospectIndustry].some(v => typeof v === 'string' && v.trim() !== '')
    const historyId = await saveGeneration(userId, form, result, scbData)
    return NextResponse.json({ ...result, quota, historyId })
  } catch (err) {
    console.error('API route error:', safeError(err))
    // AI-tjänsten överbelastad eller begränsad: tillfälligt fel, krediten återförs
    if (err instanceof Anthropic.APIError && (err.status === 429 || err.status === 529 || (err.status ?? 0) >= 500)) {
      return NextResponse.json({ error: 'AI-tjänsten är tillfälligt överbelastad. Försök igen om en stund.' }, { status: 503 })
    }
    return NextResponse.json({ error: 'Mejlförslagen kunde inte skapas just nu. Försök igen om en stund.' }, { status: 500 })
  } finally {
    if (!succeeded) await refundUsage(reservation)
  }
}
