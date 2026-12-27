import { SCB_ADVERTISING_BLOCK_NOTICE, scbAttribution, sourcePolicy } from '@/lib/leads/sources'
import { maskScbSavedLeads } from '@/lib/leads/scbChecks'
import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'
import { pool, query } from '@/lib/db'
import { exportLeadSearches } from '@/lib/leadSearches'
import { maskFormEmails } from '@/lib/history'
import { maskRecords, SuppressionUnavailableError } from '@/lib/leads/suppression'
import type { FormData } from '@/lib/types'

// Kontohantering: återautentisering, export av egna uppgifter och radering av konto.

/** Kontrollerar lösenordet för den inloggade sessionen (återautentisering vid känsliga åtgärder). */
export async function verifyCurrentPassword(req: NextRequest, password: unknown): Promise<boolean> {
  if (typeof password !== 'string' || password.length === 0 || password.length > 128) return false
  try {
    await auth.api.verifyPassword({ body: { password }, headers: req.headers })
    return true
  } catch {
    return false
  }
}

/** Exporten ska vara fullständig: kan spärrlistan inte kontrolleras avbryts den hellre än att uppgifter tyst saknas. */
function complete<T>({ rows, hidden }: { rows: T[]; hidden: boolean }): T[] {
  if (hidden) throw new SuppressionUnavailableError('Spärrlistan kunde inte kontrolleras')
  return rows
}

const PROSPECT_FIELDS = ['prospectName', 'prospectEmail', 'prospectWebsite', 'prospectIndustry'] as const

/** Kan posten innehålla mottagaruppgifter från SCB? Äldre poster utan markering räknas som SCB när de har mottagare. */
function scbHistoryRow(row: Record<string, unknown>, form: FormData): boolean {
  if (row.scb_data === true) return true
  if (row.scb_data === false) return false
  return PROSPECT_FIELDS.some(f => typeof form?.[f] === 'string' && (form[f] as string).trim() !== '')
}

/** Ersätter mottagarens namn, e-post och webbplats i alla texter (även inbäddade i genererade mejl) */
function withoutRecipient<T>(value: T, terms: RegExp[]): T {
  if (typeof value === 'string') return terms.reduce<string>((text, re) => text.replace(re, '[mottagare]'), value) as T
  if (Array.isArray(value)) return value.map(v => withoutRecipient(v, terms)) as T
  // Bara vanliga objekt (JSON): Date och andra klasser lämnas orörda (annars blir t.ex. en tidsstämpel {})
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, withoutRecipient(v, terms)])) as T
  }
  return value
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Mejlhistorik i exporten med spärrad mottagaradress dold. Får SCB-uppgifter inte exporteras (källans policy) tas
 * mottagaruppgifterna bort ur formuläret och mottagarens namn, e-post och webbplats ersätts med "[mottagare]" i de
 * genererade och redigerade texterna. Kundens egna uppgifter och texter i övrigt exporteras.
 */
async function exportEmailHistory(rows: Record<string, unknown>[]) {
  const { forms, hidden } = await maskFormEmails(rows.map(row => row.form_data as FormData))
  const scbExport = sourcePolicy('scb').export
  return complete({ rows: rows.map((row, i) => {
    const form = forms[i]
    const { scb_data: _scb, ...rest } = row
    if (scbExport || !scbHistoryRow(row, form)) return { ...rest, form_data: form }
    const raw = row.form_data as FormData
    const values = [raw?.prospectName, raw?.prospectEmail, raw?.prospectWebsite]
      .flatMap(v => typeof v === 'string' && v.trim() ? [v.trim(), v.trim().replace(/^https?:\/\//i, '').replace(/\/$/, '')] : [])
      .filter(v => v.length >= 2)
      .sort((a, b) => b.length - a.length)
    const terms = Array.from(new Set(values)).map(v => new RegExp(escapeRegExp(v), 'gi'))
    return {
      ...rest,
      // Bara texterna ersätts; id, valt förslag och tidsstämplar exporteras oförändrade
      ...withoutRecipient({ result: row.result, selected_subject: row.selected_subject, selected_body: row.selected_body }, terms),
      form_data: { ...form, ...Object.fromEntries(PROSPECT_FIELDS.map(f => [f, ''])) },
      recipient_data: 'mottagaruppgifter från SCB exporteras inte (källans villkor)',
    }
  }), hidden })
}

/** Läsbar status för ett granskningsärende i exporten */
function reviewStatus(r: Record<string, unknown>): string {
  if (r.decision === 'approved') return 'godkänt'
  if (r.decision === 'rejected') return r.stripe_verified_at ? 'avvisat, återbetalning och uppsägning verifierade' : 'avvisat'
  return r.resolved_at ? 'avslutat' : 'pågår'
}

/**
 * Alla uppgifter som är kopplade till kontot, i strukturerat format.
 * Utelämnar säkerhetsuppgifter: lösenordshash, sessionstoken, verifieringstoken och OAuth-tokens.
 * Kontaktuppgifter som är spärrade efter en invändning mot direktmarknadsföring ingår inte (lib/leads/suppression.ts).
 */
export async function exportUserData(userId: string) {
  const one = async (sql: string) => (await query(sql, [userId]))[0] ?? null
  const all = (sql: string) => query(sql, [userId])
  return {
    format: 'zoltra-export',
    exportedAt: new Date().toISOString(),
    account: await one(`SELECT email, name, "emailVerified" AS email_verified, "createdAt" AS created_at FROM users WHERE id = $1`),
    companyProfile: await one(`SELECT company_name, description, target_audience, city, updated_at FROM company_profiles WHERE user_id = $1`),
    emailSettings: await one(`SELECT email_tone, email_length, email_language, updated_at FROM user_preferences WHERE user_id = $1`),
    // Kontots id hos Stripe och den betalda perioden (inga uppgifter från Stripe utöver id:na)
    subscription: await one(`SELECT plan_id, status, current_period_start, current_period_end, cancel_at_period_end, canceled_at, created_at,
       stripe_customer_id, stripe_subscription_id, paid_through, paid_plan_id FROM subscriptions WHERE user_id = $1`),
    // Granskningsärenden för kontots köp, återbetalningar och betalningstvister. Utan administratörens id, interna
    // aviseringsfält (reservationer, försök) och Stripes händelse-id.
    billingReviews: (await all(`SELECT id, type, created_at, amount, currency, stripe_subscription_id, decision, decided_at,
       stripe_verified_at, resolved_at, customer_sent_at FROM billing_reviews WHERE user_id = $1 ORDER BY id`))
      .map(r => ({ ...r, status: reviewStatus(r) })),
    // Åtgärder i kontots egna granskningsärenden: åtgärd, resultat och tidpunkt – inte vem som utförde dem
    billingReviewActions: await all(`SELECT a.review_id, a.action, a.result, a.created_at, a.finished_at
       FROM billing_review_audit a JOIN billing_reviews r ON r.id = a.review_id
       WHERE r.user_id = $1 ORDER BY a.id`),
    purchaseConsents: await all(`SELECT plan_id, customer_type, terms_version, immediate_start_consent, created_at FROM billing_consents WHERE user_id = $1 ORDER BY created_at`),
    apiCosts: await all(`SELECT month, operation, mode, requests, external_calls, input_tokens, output_tokens, estimated_usd FROM user_api_costs WHERE user_id = $1 ORDER BY month`),
    usage: await all(`SELECT period_start, credits_used, leads_used, generations_used, sends_used FROM usage_counters WHERE user_id = $1 ORDER BY period_start`),
    emailHistory: await exportEmailHistory(await all(`SELECT id, form_data, result, selected_index, selected_subject, selected_body, created_at, scb_data FROM email_generations WHERE user_id = $1 ORDER BY created_at DESC`)),
    // Källans policy styr om sparade uppgifter ingår i exporten (lib/leads/sources.ts)
    // Efter GDPR-maskningen även SCB:s spärrstatus för SCB-leads (lib/leads/scbChecks.ts)
    savedLeads: await maskScbSavedLeads(complete(await maskRecords((await all(`SELECT id, name, email, company, status, notes, place_id, website, phone, address, source, created_at, updated_at FROM lead_contacts WHERE user_id = $1 ORDER BY created_at`))
      // Källor vars policy inte tillåter export (SCB): registeruppgifterna utelämnas, kundens egna uppgifter
      // (status, anteckningar) och tidpunkter exporteras ändå (rätten till dataportabilitet)
      .map(row => !row.place_id && row.source !== 'scb' || sourcePolicy(row.source).export ? row
        : { ...row, name: '', email: '', company: '', place_id: null, website: '', phone: '', address: '', registry_data: 'ej exporterad (källans villkor)' })
      // Källhänvisning per rad med uppgifter från SCB (SCB:s villkor vid spridning)
      .map(row => scbAttribution(row.source) && !('registry_data' in row) ? { ...row, source_attribution: scbAttribution(row.source) } : row), { email: 'email', phone: 'phone' }))),
    // Sökhistorik (30 dagar), bara källor vars policy tillåter export
    leadSearches: await exportLeadSearches(userId),
    sessions: await all(`SELECT "createdAt" AS created_at, "expiresAt" AS expires_at, "ipAddress" AS ip_address, "userAgent" AS user_agent FROM sessions WHERE "userId" = $1 ORDER BY "createdAt" DESC`),
    acceptedTerms: await all(`SELECT document, version, accepted_at FROM terms_acceptances WHERE user_id = $1 ORDER BY accepted_at`),
    introOffer: await all(`SELECT reserved_at, redeemed_at FROM intro_offer_claims WHERE user_id = $1`),
    connectedMailAccounts: await all(`SELECT provider, email, created_at FROM connected_accounts WHERE user_id = $1`),
    sentEmails: complete(await maskRecords(await all(`SELECT lead_email, lead_name, subject, body, status, sent_at FROM outbox WHERE user_id = $1 ORDER BY created_at`), { lead_email: 'email' })),
    followUpSequences: await all(`SELECT name, steps, created_at FROM sequences WHERE user_id = $1`),
    // Upplysning om reklamspärrar för uppgifter från SCB (SCB:s villkor vid vidarespridning)
    scbNotice: SCB_ADVERTISING_BLOCK_NOTICE,
  }
}

/**
 * Raderar kontot och allt som är kopplat till det i en transaktion (främmande nycklar med ON DELETE CASCADE).
 * Undantag: hashvärdet i free_credit_claims sparas för att hindra att gratiskrediter tas ut igen, och hashvärdet i
 * intro_offer_claims för ett utnyttjat introduktionserbjudande (en reservation som inte utnyttjats tas bort).
 */
export async function deleteUserAccount(userId: string): Promise<void> {
  if (!pool) throw new Error('Databas ej konfigurerad')
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // Äldre tabeller utan validerad koppling rensas uttryckligen, övrigt följer med users
    for (const table of ['sequence_enrollments', 'outbox', 'sequences', 'lead_contacts', 'connected_accounts']) {
      await client.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId])
    }
    // Hashen sparas för att hindra nya gratiskrediter, men utan koppling till det raderade kontot
    await client.query(`UPDATE free_credit_claims SET user_id = 'raderat-konto' WHERE user_id = $1`, [userId])
    await client.query('DELETE FROM intro_offer_claims WHERE user_id = $1 AND redeemed_at IS NULL', [userId])
    await client.query(`UPDATE intro_offer_claims SET user_id = 'raderat-konto' WHERE user_id = $1`, [userId])
    await client.query('DELETE FROM users WHERE id = $1', [userId])
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

const swedishDate = (d: Date | null) => d ? new Date(d).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Stockholm' }) : null

/**
 * Hindrar ett Stripe-abonnemang (som inte är avslutat) att kontot raderas? Svensk förklaring, annars null.
 * Används av /api/account/delete.
 */
export function subscriptionBlocksDeletion(sub: { status: string | null; cancel_at_period_end: boolean; cancel_at: Date | null; current_period_end: Date | null } | null): string | null {
  if (!sub) return null
  if (sub.status === 'incomplete') {
    return 'En betalning för ditt abonnemang håller på att genomföras. Vänta tills den är klar eller avbruten och försök igen, eller kontakta nils@zoltra.se.'
  }
  if (sub.cancel_at_period_end) {
    const end = swedishDate(sub.cancel_at ?? sub.current_period_end)
    return `Ditt abonnemang är uppsagt och avslutas${end ? ` ${end}` : ' vid periodens slut'}. Du kan radera kontot när abonnemanget har avslutats.`
  }
  if (sub.status === 'past_due' || sub.status === 'unpaid') {
    return 'Ditt abonnemang har en obetald faktura. Säg upp abonnemanget under Hantera abonnemang och radera kontot när det har avslutats.'
  }
  return 'Säg upp ditt abonnemang under Hantera abonnemang och radera kontot när det har avslutats.'
}
