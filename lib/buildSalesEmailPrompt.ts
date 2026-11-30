import { FormData, Tone, Length } from './types'
import { isMissingCompanyName } from './leads/companyName'

/** De tre förslagens vinklar. Titlarna visas i gränssnittet och sätts av servern, inte av AI:n. */
export const EMAIL_ANGLES = [
  { title: 'Kort och direkt', instruction: 'Short and direct: 3-4 sentences. Who we are, what we offer, one clear ask. No background, no small talk.' },
  { title: 'Personlig och relevant', instruction: 'Personal and industry-specific: open with a verified detail about the prospect (industry, location or registry data – never contact details) and connect it to how this type of business typically works, without claiming the sender has experience with such businesses.' },
  { title: 'Värdebaserad', instruction: 'Value-based: open with one concrete outcome the sender\'s offer can give this type of business (time, cost, quality or customer experience), described in general terms without invented numbers.' },
] as const

/** Vinkel 2 när inget om mottagaren är känt: branschen enligt avsändarens sökord, inga registeruppgifter */
const ANONYMOUS_PERSONAL_ANGLE = 'Personal and industry-specific: connect the offer to how this type of business (the industry given above) typically works, without stating anything about this specific company and without claiming the sender has experience with such businesses.'

const TONE_INSTRUCTIONS: Record<Tone, string> = {
  Professionell: 'Professional: factual, correct and respectful.',
  Personlig: 'Personal: warm and written directly to this specific recipient.',
  Avslappnad: 'Relaxed: light, everyday language, still polite and respectful.',
  Säljande: 'Sales-oriented: a clear value proposition and a confident call-to-action, without exaggeration or pressure.',
}

const LENGTH_INSTRUCTIONS: Record<Length, string> = {
  Kort: 'Each email body: at most 80 words.',
  Medel: 'Each email body: 80–140 words.',
  Långt: 'Each email body: 140–220 words.',
}

/**
 * Platshållare för mottagarens företagsnamn när mottagaren inte får beskrivas för AI:n (SCB-läget, se
 * app/api/generate-email/route.ts). Servern sätter in det riktiga namnet efter AI-svaret med withRecipient.
 */
export const RECIPIENT_PLACEHOLDER = '{{FÖRETAG}}'
const PLACEHOLDER_PATTERN = /\{\{\s*FÖRETAG\s*\}\}(:s|['’]s|s)?(?![A-Za-z0-9À-ÖØ-öø-ÿ])/g

/**
 * Genitiv utan felaktig böjning: förkortningar och siffror får kolon ("Café Två AB:s"), namn på s, x eller z ingen
 * ändelse ("Lindqvists"), övriga s ("Bageri Sols"). På engelska 's (eller bara apostrof efter s).
 */
function genitive(name: string, english: boolean): string {
  if (english) return /s$/i.test(name) ? `${name}'` : `${name}'s`
  if (/(?:^|[\s-])[A-ZÅÄÖÉÜ0-9]{1,5}$/.test(name)) return `${name}:s`
  return /[sxz]$/i.test(name) ? name : `${name}s`
}

/**
 * Sätter in mottagarens namn där AI:n skrev platshållaren (även med genitiv-s). Null om en platshållare finns kvar
 * i en form som inte kan sättas in säkert (t.ex. med en annan ändelse) – svaret ska då inte visas.
 */
export function withRecipient(text: string, name: string, english: boolean): string | null {
  const filled = text.replace(PLACEHOLDER_PATTERN, (_, suffix?: string) => suffix ? genitive(name, english) : name)
  return /\{\{[^}]*\}\}/.test(filled) ? null : filled
}

// Fri text begränsas så att prompten inte kan växa obegränsat
function clip(value: string | undefined, max: number): string {
  const text = (value ?? '').trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}

const EMAIL_ADDRESS = /[^\s@<>()[\]",;:]+@[^\s@<>()[\]",;:]+\.[a-z]{2,}/gi

/**
 * Dataminimering: leadets e-postadress och telefonnummer behövs inte för mejlets innehåll och skickas inte till AI:n.
 * Leadkontexten kommer från klienten, så rader med telefon eller e-post (t.ex. från en äldre version av sidan)
 * tas bort här, och e-postadresser i övrig text ersätts.
 */
export function withoutContactDetails(leadContext: string | undefined): string {
  return (leadContext ?? '')
    .split('\n')
    .filter(line => !/^\s*-?\s*(telefon|tel|phone|e-?post|e-?mail|mejl)\s*:/i.test(line))
    .map(line => line.replace(EMAIL_ADDRESS, '[e-postadress borttagen]'))
    .join('\n')
}

export function buildSalesEmailPrompt(data: FormData, leadContext?: string, previousSubjects: string[] = []): string {
  const en = data.language === 'Engelska'
  const langInstruction = en
    ? 'Write EVERYTHING (subjects, emails, analysis, LinkedIn message, follow-up) in English.'
    : 'Skriv ALLT på svenska (ämnesrader, mejl, analys, LinkedIn-meddelande och uppföljning).'

  // SCB-läget: inget om mottagaren utöver platshållaren och användarens eget sökord för bransch
  const anonymous = data.prospectName === RECIPIENT_PLACEHOLDER
  const leadData = anonymous ? '' : clip(withoutContactDetails(leadContext), 1500)
  const leadBlock = leadData
    ? `
LEAD DATA (from the lead source, e.g. SCB's business register or Google Places). Name, address, industry and size are facts – but nothing beyond them. The website is marked with source and certainty; it is not a fact to build the email on:
${leadData}
`
    : ''

  const avoidBlock = previousSubjects.length
    ? `
The user asked for NEW suggestions. Do not reuse or closely paraphrase these earlier subject lines, and use new wording in the emails:
${previousSubjects.map(s => `- ${clip(s, 150)}`).join('\n')}
`
    : ''

  return `You are an expert B2B sales copywriter helping small and medium Swedish businesses with cold outreach.

${langInstruction}

SENDER COMPANY:
- Name: ${clip(data.companyName, 200)}
- What they do: ${clip(data.companyDescription, 600)}
${clip(data.productService, 300) ? `- Product/Service: ${clip(data.productService, 300)}\n` : ''}- Primary audience (who the sender wants to reach – NOT a claim of experience with them): ${clip(data.targetAudience, 300) || 'Not provided'}
- Based in: ${clip(data.companyCity, 100) || 'Not provided'}

PROSPECT:
- Company: ${anonymous
  ? `${RECIPIENT_PLACEHOLDER} – a placeholder; the real company name is inserted afterwards. Write ${RECIPIENT_PLACEHOLDER} exactly like this (with the braces) wherever the company name belongs. Never add endings to it (no genitive -s, no definite form) – rephrase instead, e.g. "hos ${RECIPIENT_PLACEHOLDER}", "för ${RECIPIENT_PLACEHOLDER}" / "at ${RECIPIENT_PLACEHOLDER}". Nothing else is known about the recipient company: no location, size or other details.`
  : isMissingCompanyName(data.prospectName)
  ? 'Unknown – the company name is missing. Never mention, guess or invent a company name; refer to the recipient naturally (e.g. "er verksamhet" / "your business").'
  : clip(data.prospectName, 200)}
- Website (entered or pre-filled for the user, not verified): ${clip(data.prospectWebsite, 200) || 'Not provided'}
- Industry${anonymous ? ' (the sender\'s own search term – a type of business, not a verified fact about this company)' : ''}: ${clip(data.prospectIndustry, 200) || 'Not provided'}
- Sender's own reason for reaching out (an assumption, not a verified fact): ${clip(data.prospectProblem, 500) || 'Not specified'}
${leadBlock}${avoidBlock}
EMAIL SETTINGS (mandatory, apply to every text):
- Tone: ${TONE_INSTRUCTIONS[data.tone]} Use this tone in all emails, the LinkedIn message and the follow-up.
- Length: ${LENGTH_INSTRUCTIONS[data.length]}
- Call-to-action: every email and the follow-up end with one clear ask matching "${clip(data.cta, 100)}".

FACT RULES (most important):
- Use ONLY facts stated above. Never invent names of people, numbers, prices, results, customers, references, awards or anything about the prospect's situation, plans or problems.
- SENDER FACTS: describe the sender ONLY with what is stated under SENDER COMPANY. Never invent or imply the sender's experience, specialisation or focus on the prospect's industry ("vi arbetar specifikt med byggföretag", "vi har lång erfarenhet av…", "we specialise in…"), existing customers or references ("många av våra kunder…", "companies like yours"), results, guarantees or previous assignments, unless the sender's own description states it explicitly.
- Never claim knowledge of the prospect's internal operations (their routines, systems, staff, finances or current suppliers).
- Do not claim to have visited their website or premises, read reviews or spoken to anyone.
- Contact details (website) are not facts about the prospect. Never draw conclusions from them (e.g. about size, offering, locations or online presence) and never mention them as facts. Details marked as unconfirmed may belong to another company, and company-level details do not necessarily apply to this specific workplace.
- The sender's reason for reaching out is an assumption: phrase it as a question or possibility, never as a fact.
- Keep verified facts and possible needs apart: anything not stated above is at most a possible need and must be phrased as a question or possibility, never as a fact about the prospect.
- Possible needs are hypotheses, everywhere (customer analysis, all 3 emails, LinkedIn message and follow-up): phrase them with "kan", "kanske", "skulle kunna" / "may", "might", "could", or as a question. Acceptable: "ni kan ha behov av löpande lönehantering". Not acceptable: "ni behöver hjälp med lönehantering", "företaget behöver…", "you need…".
- Never assume operational problems or shortcomings ("ni har säkert svårt att…", "you probably struggle with…"). Describe value positively and let the prospect judge whether it applies.
- When information is missing, stay general rather than guessing. Use a neutral greeting (no invented contact name) and sign with the sender company name only.

WRITING RULES:
- Write like a real human, not a marketing bot. No exaggerated claims and no generic sales phrases, e.g. "jag hoppas att allt är bra", "jag skriver för att", "ta ert företag till nästa nivå", "unik möjlighet", "I hope this finds you well", "just reaching out", "game-changer".
- Write exactly 3 emails that are clearly different from each other, in this order:
${EMAIL_ANGLES.map((a, i) => `  ${i + 1}. ${anonymous && i === 1 ? ANONYMOUS_PERSONAL_ANGLE : a.instruction}`).join('\n')}
- The 3 emails must not share opening lines, sentences or main argument; each uses its own angle.
- Make each email relevant to the prospect's business: connect the sender's offer to the prospect's verified industry (and size or location if given), not to generic benefits.
- Each email has its own subject line: short (max 8 words), specific, not clickbait. All 3 subject lines must be different.
- LinkedIn message: max 40 words. A natural connection request: one short reason for connecting and, at most, a light question. No pitch, no prices, no meeting request.
- Follow-up email: max 80 words. No earlier contact with the prospect is verified, so write it as a standalone, value-adding contact proposal that makes sense on its own: ONE new value argument not used in the 3 emails and a soft ask. Never claim or imply that any earlier email, call, meeting or reply has taken place (no "following up", "as I wrote", "uppföljning på mitt mejl", "som jag skrev").

Return ONLY valid JSON — no markdown, no backticks, no explanation — with exactly this structure:

{
  "customerAnalysis": "Three short parts on separate lines. '${en ? 'Verified:' : 'Verifierat:'}' only facts stated above about the prospect (write that little is known if so). '${en ? 'Possible needs:' : 'Möjliga behov:'}' 1-2 plausible needs, phrased as hypotheses (${en ? '"may need…"' : '"kan ha behov av…"'}), never as facts. '${en ? 'Selling points:' : 'Säljargument:'}' 1-2 reasons why the sender's offer could fit, based only on the sender's description (no invented experience, customers or results)",
  "emails": [
    { "subject": "Subject line 1", "body": "Email 1" },
    { "subject": "Subject line 2", "body": "Email 2" },
    { "subject": "Subject line 3", "body": "Email 3" }
  ],
  "linkedinMessage": "LinkedIn message",
  "followUpEmail": "Follow-up email"
}`
}
