import { pool } from '@/lib/db'
import { sendAuthEmail } from '@/lib/mail/authEmail'
import { businessDaysElapsed } from '@/lib/billing/businessDays'
import { CUSTOMER_NOTIFY_TYPES, notifiableSql } from '@/lib/billing/reviews'

// Aviseringar för billing_reviews (migrering 26): administratören vid varje nytt ärende, kunden vid spärrande ärenden
// och en påminnelse till administratören när ett ärende är olöst efter 2 svenska arbetsdagar.
// Säker leverans: raden reserveras atomiskt (claimed_at, lease 10 min) och markeras som skickad (sent_at) först när
// Resend har bekräftat. Misslyckas utskicket släpps reservationen; ett serveravbrott släpper den efter lease-tiden.
// Resends Idempotency-Key gör att ett nytt försök efter ett avbrott inte ger två mejl (inom 24 timmar).
// Informationshändelser (återbetalning, avslutad tvist) aviseras aldrig, inte heller äldre rader med notify = true.
// Mejlen innehåller inga personuppgifter utöver mottagarens egen adress, och aldrig orsak eller betalningsdetaljer.

export const ADMIN_EMAIL = 'nils@zoltra.se'
const LEASE = "interval '10 minutes'"
export const MAX_ATTEMPTS = 8
const BATCH = 20

export type Channel = 'admin' | 'customer' | 'escalation'
export const CHANNELS: Channel[] = ['admin', 'customer', 'escalation']

const UNRESOLVED = `(decision IS NULL OR (decision = 'rejected' AND stripe_verified_at IS NULL))`
const CANDIDATES: Record<Channel, string> = {
  admin: 'TRUE',
  customer: `type = ANY($2) AND user_id IS NOT NULL`,
  escalation: `${UNRESOLVED} AND created_at < $1::timestamptz - interval '2 days'`,
}

interface Claimed { id: string; type: string; stripe_event_id: string; created_at: Date; email: string | null; claimed_at: Date }

const environment = () => (process.env.VERCEL ? process.env.VERCEL_ENV ?? 'unknown' : 'local')

function message(channel: Channel, r: Claimed): { to: string; subject: string; text: string } | null {
  const ref = `Ärende ${r.id} (${r.type}), Stripe-händelse ${r.stripe_event_id}, miljö ${environment()}.`
  const manage = 'Hantera ärendet via /api/admin/billing-reviews (beslut och Stripe-verifiering).'
  if (channel === 'admin') return { to: ADMIN_EMAIL, subject: `Zoltra: nytt granskningsärende ${r.id}`, text: `Ett köp kräver manuell granskning.\n\n${ref}\n${manage}\n` }
  if (channel === 'escalation') return { to: ADMIN_EMAIL, subject: `Zoltra: granskningsärende ${r.id} är olöst efter 2 arbetsdagar`, text: `Ärendet är fortfarande olöst.\n\n${ref}\n${manage}\nIngen automatisk återbetalning görs.\n` }
  if (!r.email) return null
  return {
    to: r.email,
    subject: 'Ditt köp av Zoltra Leads granskas',
    text: 'Hej!\n\nTack för ditt köp. Innan betalplanen aktiveras behöver vi kontrollera köpet manuellt. Under granskningen '
      + 'gäller Free. Du ser status under Konto i Zoltra.\n\nDu får besked inom två arbetsdagar. '
      + `Har du frågor kan du skriva till ${ADMIN_EMAIL}.\n\nVänliga hälsningar\nZoltra\n`,
  }
}

async function claim(channel: Channel, id: string, now: Date): Promise<Claimed | null> {
  const { rows } = await pool!.query<Claimed>(
    `UPDATE billing_reviews b SET ${channel}_claimed_at = $2, ${channel}_attempts = COALESCE(${channel}_attempts, 0) + 1
     WHERE b.id = $1 AND ${notifiableSql('b.')} AND b.${channel}_sent_at IS NULL AND COALESCE(b.${channel}_attempts, 0) < ${MAX_ATTEMPTS}
       AND (b.${channel}_claimed_at IS NULL OR b.${channel}_claimed_at < $2::timestamptz - ${LEASE})
     RETURNING b.id, b.type, b.stripe_event_id, b.created_at, b.${channel}_claimed_at AS claimed_at,
       (SELECT email FROM users u WHERE u.id = b.user_id) AS email`,
    [id, now])
  return rows[0] ?? null
}

/** Skickar väntande aviseringar och påminnelser. Kan köras samtidigt och om igen. Antal skickade per kanal. */
export async function processReviewNotifications(nowMs = Date.now()): Promise<Record<Channel, number>> {
  const sent: Record<Channel, number> = { admin: 0, customer: 0, escalation: 0 }
  if (!pool) return sent
  const now = new Date(nowMs)
  for (const channel of ['admin', 'customer', 'escalation'] as Channel[]) {
    const params: unknown[] = [now]
    if (channel === 'customer') params.push(CUSTOMER_NOTIFY_TYPES)
    const { rows } = await pool.query<{ id: string; created_at: Date }>(
      `SELECT id, created_at FROM billing_reviews WHERE ${notifiableSql()} AND ${channel}_sent_at IS NULL
         AND COALESCE(${channel}_attempts, 0) < ${MAX_ATTEMPTS} AND (${channel}_claimed_at IS NULL OR ${channel}_claimed_at < $1::timestamptz - ${LEASE})
         AND ${CANDIDATES[channel]} ORDER BY id LIMIT ${BATCH}`, params)
    for (const candidate of rows) {
      if (channel === 'escalation' && !businessDaysElapsed(new Date(candidate.created_at).getTime(), nowMs)) continue
      const row = await claim(channel, candidate.id, now)
      if (!row) continue
      const mail = message(channel, row)
      try {
        if (mail) await sendAuthEmail(mail, `zoltra-billing-review-${row.id}-${channel}`)
        // Utan mottagare (kontot raderat) finns inget att skicka – markeras som hanterad
        await pool.query(`UPDATE billing_reviews SET ${channel}_sent_at = $3 WHERE id = $1 AND ${channel}_claimed_at = $2`, [row.id, row.claimed_at, now])
        if (mail) sent[channel]++
      } catch (err) {
        console.error('[zoltra] Avisering för granskningsärende misslyckades – försöker igen senare', { review: row.id, channel, error: (err as Error)?.constructor?.name })
        await pool.query(`UPDATE billing_reviews SET ${channel}_claimed_at = NULL WHERE id = $1 AND ${channel}_claimed_at = $2`, [row.id, row.claimed_at])
      }
    }
  }
  return sent
}
