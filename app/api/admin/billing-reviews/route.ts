import { randomUUID } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { pool } from '@/lib/db'
import { verifyCurrentPassword } from '@/lib/account'
import { clientIp, enforceRateLimit } from '@/lib/rateLimit'
import { getStripe, logStripeError } from '@/lib/billing/config'
import { PURCHASE_TYPES, actionableSql, notifiableSql, reviewCategory, reversalApprovalProblem, stripeRefundProblem, type ReviewRow } from '@/lib/billing/reviews'
import { isBillingAdmin } from '@/lib/billing/admin'
import { CHANNELS, MAX_ATTEMPTS, processReviewNotifications } from '@/lib/billing/reviewNotify'
import { waitUntil } from '@vercel/functions'

// Administration av granskningsärenden (billing_reviews, migrering 27). Ingen automatisk återbetalning eller uppsägning.
// - Bara inloggade användare i ZOLTRA_ADMIN_USER_IDS; ändringar kräver lösenord, eget ursprung och JSON.
// - approve: godkänner ärendet och släpper spärren (redan betald period gäller direkt).
// - reject: avvisar köpet. Spärren gäller alltid. Återbetala och säg upp manuellt i Stripe, därefter verify_stripe.
// - verify_stripe: kontrollerar via Stripes API att återbetalning och uppsägning är gjorda och avslutar ärendet.
// - retry_notify: nytt försök med aviseringar som gett upp efter MAX_ATTEMPTS (nollställer försök och reservation).
// Varje åtgärd skrivs i billing_review_audit (pending → ok/denied) i samma transaktion som ändringen; misslyckas den
// rullas allt tillbaka och ett 'failed' skrivs separat. Inga personuppgifter i svar eller logg utöver användar-id.

export const dynamic = 'force-dynamic'
const LIMIT = 30
const WINDOW_MS = 10 * 60 * 1000
const ACTIONS = ['approve', 'reject', 'verify_stripe', 'retry_notify'] as const
type Action = typeof ACTIONS[number]

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const environment = () => (process.env.VERCEL ? process.env.VERCEL_ENV ?? 'unknown' : 'local')


function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  if (!origin || req.headers.get('sec-fetch-site') === 'cross-site') return false
  const hosts = new Set([req.headers.get('host'), req.nextUrl.host])
  try { if (process.env.BETTER_AUTH_URL) hosts.add(new URL(process.env.BETTER_AUTH_URL).host) } catch { /* ignoreras */ }
  try { return hosts.has(new URL(origin).host) } catch { return false }
}

async function admin(req: NextRequest): Promise<string | NextResponse> {
  if (!pool) return json({ error: 'Hittades inte.' }, 404)
  const userId = await getUserId(req)
  if (!userId) return json({ error: 'Logga in.' }, 401)
  if (!isBillingAdmin(userId)) return json({ error: 'Saknar behörighet.' }, 403)
  const limited = await enforceRateLimit([`billing-review-admin:${userId}`, `billing-review-admin-ip:${clientIp(req)}`], LIMIT, WINDOW_MS)
  return limited ?? userId
}

/** Olösta ärenden och de senaste besluten */
export async function GET(req: NextRequest) {
  const who = await admin(req)
  if (typeof who !== 'string') return who
  const failed = CHANNELS.map(c => `(${notifiableSql()} AND ${c}_sent_at IS NULL AND COALESCE(${c}_attempts, 0) >= ${MAX_ATTEMPTS})`).join(' OR ')
  const { rows } = await pool!.query(
    `SELECT id, type, user_id, stripe_event_id, stripe_subscription_id, created_at, decision, decided_at, stripe_verified_at, resolved_at,
       ${CHANNELS.map(c => `${c}_sent_at, ${c}_attempts`).join(', ')},
       ARRAY_REMOVE(ARRAY[${CHANNELS.map(c => `CASE WHEN ${notifiableSql()} AND ${c}_sent_at IS NULL AND COALESCE(${c}_attempts, 0) >= ${MAX_ATTEMPTS} THEN '${c}' END`).join(', ')}], NULL) AS failed_notifications
     FROM billing_reviews
     WHERE ${actionableSql()} AND (decision IS NULL OR (decision = 'rejected' AND stripe_verified_at IS NULL)
       OR decided_at > now() - interval '30 days' OR ${failed})
     ORDER BY id DESC LIMIT 200`)
  // Informationshändelser (återbetalningar, avslutade tvister): bara historik, inga åtgärder
  const { rows: history } = await pool!.query(
    `SELECT id, type, user_id, stripe_event_id, stripe_subscription_id, amount, currency, created_at
     FROM billing_reviews WHERE NOT (${actionableSql()}) AND created_at > now() - interval '90 days' ORDER BY id DESC LIMIT 200`)
  return json({ reviews: rows.map(r => ({ ...r, category: reviewCategory(r.type) })), history, maxAttempts: MAX_ATTEMPTS })
}

/** Problem med åtgärden för ärendets nuvarande läge, eller null */
function stateProblem(action: Action, r: ReviewRow & { failed: boolean }): string | null {
  if (reviewCategory(r.type) === 'info') return 'informationshändelser kräver inget beslut'
  if (action === 'retry_notify') return r.failed ? null : 'inga aviseringar har gett upp'
  if (action === 'approve') return r.decision ? 'ärendet är redan beslutat' : null
  if (action === 'reject') {
    if (r.decision) return 'ärendet är redan beslutat'
    return (PURCHASE_TYPES as readonly string[]).includes(r.type) ? null : 'ärendetypen kan inte avvisas'
  }
  if (r.decision !== 'rejected') return 'bara avvisade ärenden verifieras i Stripe'
  return r.stripe_verified_at ? 'Stripe-verifieringen är redan gjord' : null
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req) || !req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return json({ error: 'Otillåtet ursprung.' }, 403)
  }
  const who = await admin(req)
  if (typeof who !== 'string') return who
  const body = await req.json().catch(() => null) as { action?: unknown; reviewId?: unknown; password?: unknown } | null
  if (!body || typeof body !== 'object') return json({ error: 'Ogiltig förfrågan.' }, 400)
  if (!await verifyCurrentPassword(req, body.password)) return json({ error: 'Fel lösenord.' }, 403)
  const action = body.action as Action
  if (!ACTIONS.includes(action)) return json({ error: `Ange action: ${ACTIONS.join(', ')}.` }, 400)
  const reviewId = typeof body.reviewId === 'number' || typeof body.reviewId === 'string' ? String(body.reviewId) : ''
  if (!/^[1-9][0-9]{0,17}$/.test(reviewId)) return json({ error: 'Ange reviewId.' }, 400)
  // Stripe-kontroller görs före transaktionen (inga Stripe-anrop medan ärendet är låst). Läget kontrolleras igen
  // under låset; har ärendet ändrats under tiden utförs inget.
  const select = `SELECT id, type, user_id, stripe_event_id, stripe_subscription_id, decision, stripe_verified_at,
       ${CHANNELS.map(c => `(${notifiableSql()} AND ${c}_sent_at IS NULL AND COALESCE(${c}_attempts, 0) >= ${MAX_ATTEMPTS})`).join(' OR ')} AS failed
     FROM billing_reviews WHERE id = $1`
  const before = (await pool!.query<ReviewRow & { failed: boolean }>(select, [reviewId])).rows[0]
  const needsStripe = action === 'verify_stripe' || (action === 'approve' && before?.type === 'payment_reversed')
  const stripe = needsStripe ? getStripe() : null
  if (needsStripe && !stripe) return json({ error: 'Stripe är inte konfigurerat.' }, 503)
  let stripeProblem: string | null = null
  if (stripe && before && !stateProblem(action, before)) {
    try {
      stripeProblem = action === 'verify_stripe' ? await stripeRefundProblem(stripe, pool!, before) : await reversalApprovalProblem(stripe, pool!, before)
    } catch (err) {
      logStripeError('Stripe-kontroll av granskningsärende misslyckades', err)
      stripeProblem = 'Stripe kunde inte kontrolleras – försök igen'
    }
  }

  const auditId = randomUUID()
  const client = await pool!.connect()
  try {
    await client.query('BEGIN')
    // Auditraden skrivs först; kan den inte skrivas utförs inget
    await client.query(
      'INSERT INTO billing_review_audit (audit_id, review_id, admin_user_id, action, environment) VALUES ($1, $2, $3, $4, $5)',
      [auditId, reviewId, who, action, environment()])
    const { rows } = await client.query<ReviewRow & { failed: boolean }>(`${select} FOR UPDATE`, [reviewId])
    const review = rows[0]
    const changed = review && before && (review.decision !== before.decision
      || String(review.stripe_verified_at) !== String(before.stripe_verified_at) || review.failed !== before.failed)
    const problem = !review || !before ? 'ärendet finns inte'
      : changed ? 'ärendet ändrades under kontrollen – försök igen'
      : stateProblem(action, review) ?? stripeProblem
    if (problem) {
      await client.query(`UPDATE billing_review_audit SET result = 'denied', finished_at = now() WHERE audit_id = $1`, [auditId])
      await client.query('COMMIT')
      return json({ error: `Åtgärden utfördes inte: ${problem}.`, auditId }, review ? 409 : 404)
    }
    if (action === 'retry_notify') {
      // Bara kanaler som gett upp; ett skickat mejl skickas aldrig igen
      for (const c of CHANNELS) {
        await client.query(
          `UPDATE billing_reviews SET ${c}_attempts = 0, ${c}_claimed_at = NULL
           WHERE id = $1 AND ${notifiableSql()} AND ${c}_sent_at IS NULL AND COALESCE(${c}_attempts, 0) >= ${MAX_ATTEMPTS}`, [reviewId])
      }
    } else if (action === 'verify_stripe') {
      await client.query(
        `UPDATE billing_reviews SET stripe_verified_at = now(), stripe_verified_by = $2, stripe_verified_audit_id = $3, resolved_at = now() WHERE id = $1`,
        [reviewId, who, auditId])
    } else {
      // Godkännande avslutar ärendet; ett avvisat ärende avslutas först efter Stripe-verifieringen
      await client.query(
        `UPDATE billing_reviews SET decision = $2, decided_at = now(), decided_by = $3, decision_audit_id = $4,
           resolved_at = CASE WHEN $2 = 'approved' THEN now() ELSE resolved_at END WHERE id = $1`,
        [reviewId, action === 'approve' ? 'approved' : 'rejected', who, auditId])
    }
    await client.query(`UPDATE billing_review_audit SET result = 'ok', finished_at = now() WHERE audit_id = $1`, [auditId])
    await client.query('COMMIT')
    console.info('[zoltra] Granskningsärende hanterat', { review: reviewId, action, auditId })
    if (action === 'retry_notify') waitUntil(processReviewNotifications().then(() => undefined, () => undefined))
    return json({ ok: true, auditId })
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null)
    console.error('[zoltra] Granskningsärende kunde inte hanteras', { review: reviewId, action, error: (err as Error)?.constructor?.name })
    await pool!.query(
      `INSERT INTO billing_review_audit (audit_id, review_id, admin_user_id, action, environment, result, finished_at) VALUES ($1, $2, $3, $4, $5, 'failed', now())`,
      [auditId, reviewId, who, action, environment()]).catch(() => null)
    return json({ error: 'Åtgärden kunde inte utföras. Inget har ändrats.', auditId }, 500)
  } finally {
    client.release()
  }
}
