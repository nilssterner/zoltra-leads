import { query, queryOne } from '@/lib/db'
import { cfarNrOf, contactAccess } from '@/lib/leads/scbChecks'
import { contactGrantAllows } from '@/lib/leads/contactGrant'
import { SEARCH_RETENTION_DAYS } from '@/lib/leadSearches'

// Serverns kontroll av SCB:s e-postspärr innan ett AI-mejlförslag skapas (app/api/generate-email/route.ts).
// Gränssnittet döljer knappen (lib/leads/emailBlock.ts), men det räcker inte: ett direkt API-anrop ska inte kunna
// kringgå spärren. Spärrstatusen läses bara från scb_workplace_checks, som fylls från SCB:s eget svar – aldrig från
// klientens uppgifter (emailStatus, contactStatus, källa). Samma regler som för sparade leads (contactAccess):
// kontroll högst 14 dagar gammal och kod 1 för både reklam och e-post. Allt annat spärrar (fail closed).
//
// Vilka SCB-arbetsställen kontrolleras:
//  1. Det lead klienten anger (leadId "scb:<cfarNr>"). Det måste höra till kontot: en giltig behörighet från en egen
//     sökning, en egen sökning i sökhistoriken eller ett eget sparat lead. Annars räknas statusen som okänd.
//  2. Alltid också kontots egna SCB-leads med samma företagsnamn enligt nameKey (sparade leads och sökningar inom lagringstiden).
//     Det stoppar att klienten utelämnar eller byter leadId. Ett helt manuellt mejl till ett företag som inte finns
//     bland kontots SCB-uppgifter påverkas inte.

export type DraftDenial = 'blocked' | 'unknown'

export const SCB_DRAFT_BLOCKED_ERROR = 'Företaget har spärrat e-post för marknadsföring hos SCB. Mejlförslag kan därför inte skapas för det här företaget.'
export const SCB_DRAFT_UNKNOWN_ERROR = 'Mejlförslag kan skapas när SCB:s spärrstatus för e-post är kontrollerad. Hämta kontaktuppgifterna för företaget först.'

interface CheckRow { cfar_nr: string | number; reklam_code: number | null; telefon_code: number | null; epost_code: number | null; status: string; checked_at: Date | string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RETAINED = `created_at >= NOW() - INTERVAL '${SEARCH_RETENTION_DAYS} days'`

// Bolagsformer som ofta läggs till eller tas bort i namnet ("Exempel AB" = "Exempel")
// RegExp-konstruktorn: projektets TypeScript-mål tillåter inte u-flaggan i literaler
const MARKS = new RegExp('\\p{M}', 'gu')
const NOT_ALNUM = new RegExp('[^\\p{L}\\p{N}]', 'gu')
const COMPANY_FORMS = /(aktiebolag|handelsbolag|kommanditbolag|ekonomiskforening|ab|hb|kb)(publ)?$/

/**
 * Jämförelsenyckel för företagsnamn. Medvetet grov (hellre en spärr för mycket än för lite): kompatibilitetsform
 * (helbreddstecken), utan diakritiska tecken (ä = a, även nedbruten form), utan osynliga tecken, blanksteg och skiljetecken,
 * gemener, och utan bolagsform på slutet. Tom nyckel om inget återstår.
 */
export function nameKey(name: unknown): string {
  if (typeof name !== 'string') return ''
  const letters = name.normalize('NFKD').replace(MARKS, '').toLocaleLowerCase('sv-SE').replace(NOT_ALNUM, '')
  return letters.replace(COMPANY_FORMS, '') || letters
}

/** Hör SCB-arbetsstället till kontot (egen behörighet, sökning eller sparat lead)? Fel räknas som nej. */
async function ownsScbLead(userId: string, leadId: string, cfarNr: number, searchId: unknown, grant: unknown): Promise<boolean> {
  if (contactGrantAllows(grant, userId, cfarNr)) return true
  if (typeof searchId === 'string' && UUID.test(searchId)) {
    const row = await queryOne(
      `SELECT 1 AS ok FROM lead_searches WHERE id = $1 AND user_id = $2 AND source = 'scb' AND ${RETAINED}
       AND results @> jsonb_build_array(jsonb_build_object('id', $3::text))`, [searchId, userId, leadId])
    if (row) return true
  }
  return Boolean(await queryOne(`SELECT 1 AS ok FROM lead_contacts WHERE user_id = $1 AND place_id = $2`, [userId, leadId]))
}

/**
 * Kontots egna SCB-arbetsställen med samma namnnyckel (sparade leads och sökningar inom lagringstiden). Jämförelsen
 * görs här och inte i SQL, så att samma normalisering gäller för båda sidor.
 */
async function scbLeadsNamed(userId: string, key: string): Promise<number[]> {
  const rows = await query<{ id: string | null; name: string | null }>(
    `SELECT place_id AS id, name FROM lead_contacts
       WHERE user_id = $1 AND (source = 'scb' OR place_id LIKE 'scb:%')
     UNION ALL
     SELECT r.elem->>'id' AS id, r.elem->>'name' AS name FROM lead_searches s, jsonb_array_elements(s.results) AS r(elem)
       WHERE s.user_id = $1 AND s.source = 'scb' AND s.${RETAINED}`,
    [userId],
  )
  // Ett sparat SCB-lead utan giltigt id (t.ex. efter rensning) går inte att kontrollera: räknas som okänt (-1)
  return rows.filter(r => nameKey(r.name) === key).map(r => cfarNrOf(r.id) ?? -1)
}

/**
 * Null om mejlförslaget får skapas, annars 'blocked' (spärr enligt SCB) eller 'unknown' (status saknas, är för
 * gammal, leadet hör inte till kontot eller databasen kunde inte läsas). Påverkar inte leads från andra källor.
 */
export async function scbDraftDenial(userId: string, input: { leadId?: unknown; searchId?: unknown; contactGrant?: unknown; prospectName?: unknown }): Promise<DraftDenial | null> {
  try {
    const cfarNrs: number[] = []
    let denial: DraftDenial | null = null
    if (input.leadId !== undefined && input.leadId !== null && input.leadId !== '') {
      const leadId = typeof input.leadId === 'string' ? input.leadId : ''
      // Bara SCB-id kontrolleras här; andra källors id (t.ex. Google Places) påverkas inte. Allt som liknar ett SCB-id
      // (annat skiftläge, blanksteg) räknas som SCB och måste då vara ett giltigt, eget id.
      if (/^\s*scb/i.test(leadId)) {
        const cfarNr = cfarNrOf(leadId)
        if (cfarNr === null || !await ownsScbLead(userId, leadId, cfarNr, input.searchId, input.contactGrant)) denial = 'unknown'
        else cfarNrs.push(cfarNr)
      } else if (typeof input.leadId !== 'string') denial = 'unknown'
    }
    const key = nameKey(input.prospectName)
    if (key) {
      for (const n of await scbLeadsNamed(userId, key)) {
        if (n === -1) denial ??= 'unknown'
        else cfarNrs.push(n)
      }
    }
    const unique = Array.from(new Set(cfarNrs))
    if (unique.length) {
      const rows = await query<CheckRow>(
        'SELECT cfar_nr, reklam_code, telefon_code, epost_code, status, checked_at FROM scb_workplace_checks WHERE cfar_nr = ANY($1::bigint[])',
        [unique],
      )
      const checks = new Map(rows.map(r => [Number(r.cfar_nr), r]))
      const now = Date.now()
      for (const cfarNr of unique) {
        const access = contactAccess(checks.get(cfarNr), now)
        if (access.email) continue
        // Spärr går före okänt: användaren får det mest träffande beskedet
        if (access.reason === 'advertising' || access.reason === 'channel') return 'blocked'
        denial ??= 'unknown'
      }
    }
    return denial
  } catch (err) {
    console.error(`[zoltra] SCB-spärr för mejlförslag kunde inte kontrolleras – inget förslag skapas: ${(err as Error)?.constructor?.name ?? 'Error'}`)
    return 'unknown'
  }
}
