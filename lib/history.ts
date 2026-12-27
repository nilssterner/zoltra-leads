import { query, queryOne } from '@/lib/db'
import { FormData, GenerateResponse, HistoryEntry } from '@/lib/types'
import { loadSuppressions, maskRecords } from '@/lib/leads/suppression'

// Historik över mejlgenereringar per användare (tabellen email_generations).
// Att spara och redigera kostar inga krediter.
// Mottagarens e-post (prospectEmail) sparas inte om den är spärrad efter en invändning, och döljs när historiken
// läses – även i poster från före spärren (lib/leads/suppression.ts). Databasraden ändras inte.

const MAX_ENTRIES_PER_USER = 50

const FORM_KEYS: (keyof FormData)[] = [
  'companyName', 'companyDescription', 'productService', 'targetAudience', 'companyCity',
  'searchCity', 'leadIndustry', 'leadCriteria', 'searchRadiusKm',
  'prospectName', 'prospectEmail', 'prospectWebsite', 'prospectIndustry', 'prospectProblem',
  'tone', 'length', 'language', 'cta',
]

/** Endast kända formulärfält sparas, och texter begränsas i längd. */
function pickFormData(form: FormData): FormData {
  const picked: Record<string, unknown> = {}
  for (const key of FORM_KEYS) {
    const value = form[key]
    picked[key] = typeof value === 'string' ? value.slice(0, 2000) : value
  }
  return picked as unknown as FormData
}

interface GenerationRow {
  id: string
  form_data: FormData
  result: GenerateResponse
  selected_index: number | null
  selected_subject: string | null
  selected_body: string | null
  created_at: Date
}

function toEntry(row: GenerationRow): HistoryEntry {
  return {
    id: row.id,
    timestamp: new Date(row.created_at).getTime(),
    formData: row.form_data,
    result: row.result,
    selected: row.selected_index === null
      ? null
      : { index: row.selected_index, subject: row.selected_subject ?? '', body: row.selected_body ?? '' },
  }
}

/** Mottagarens e-post tas bort om den är spärrad, eller om spärrlistan inte kan kontrolleras. */
async function withoutSuppressedEmail(form: FormData): Promise<FormData> {
  if (!form.prospectEmail) return form
  const allowed = await loadSuppressions([['email', form.prospectEmail]]).then(check => !check.has('email', form.prospectEmail), () => false)
  return allowed ? form : { ...form, prospectEmail: '' }
}

/** Formulärdata i sparade poster med spärrad mottagaradress dold. hidden: listan kunde inte kontrolleras (allt dolt). */
export async function maskFormEmails(forms: FormData[]): Promise<{ forms: FormData[]; hidden: boolean }> {
  const { rows, hidden } = await maskRecords(forms.map(form => form ?? ({} as FormData)), { prospectEmail: 'email' })
  return { forms: rows.map(({ suppressed: _suppressed, ...form }) => form as FormData), hidden }
}

/**
 * Sparar en lyckad generering. Returnerar id, eller null om sparandet misslyckades (genereringen gäller ändå).
 * scbData: mottagaren kommer (eller kan komma) från SCB – posten raderas då efter SCB:s lagringstid
 * (lib/leads/scbRetention.ts).
 */
export async function saveGeneration(userId: string, form: FormData, result: GenerateResponse, scbData = false): Promise<string | null> {
  try {
    const row = await queryOne<{ id: string }>(
      'INSERT INTO email_generations (user_id, form_data, result, scb_data) VALUES ($1, $2, $3, $4) RETURNING id',
      [userId, JSON.stringify(pickFormData(await withoutSuppressedEmail(form))), JSON.stringify(result), scbData]
    )
    // Behåll de senaste posterna per användare
    await query(
      `DELETE FROM email_generations WHERE user_id = $1 AND id NOT IN (
         SELECT id FROM email_generations WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${MAX_ENTRIES_PER_USER})`,
      [userId]
    )
    return row?.id ?? null
  } catch (err) {
    console.error('[zoltra] Kunde inte spara historik:', err)
    return null
  }
}

export async function listGenerations(userId: string, limit = 20): Promise<HistoryEntry[]> {
  const rows = await query<GenerationRow>(
    `SELECT id, form_data, result, selected_index, selected_subject, selected_body, created_at
     FROM email_generations WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [userId, limit]
  )
  const { forms } = await maskFormEmails(rows.map(row => row.form_data))
  return rows.map((row, i) => toEntry({ ...row, form_data: forms[i] }))
}
