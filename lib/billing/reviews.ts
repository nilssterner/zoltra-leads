import type Stripe from 'stripe'
import type { PoolClient } from 'pg'
import { pool } from '@/lib/db'

// Granskning av betalda köp utan förmåner (billing_reviews, migrering 26–27).
// - Spärr: ett ärende av typ HOLD_TYPES för kontot spärrar betalda förmåner tills det uttryckligen godkänts
//   (decision = 'approved'). Ett avvisat ärende spärrar alltid. resolved_at påverkar inte spärren.
// - Ingen automatisk återbetalning eller uppsägning: avvisade köp hanteras manuellt i Stripe och verifieras här.

/** Ärendetyper som spärrar kontots betalda förmåner (payment_reversed: full återbetalning eller tvist på aktuellt abonnemang) */
export const HOLD_TYPES = ['billing_country', 'live_pilot_not_allowed', 'payment_reversed'] as const
/** Spärrande ärenden där kunden får mejlet om att köpet granskas */
export const CUSTOMER_NOTIFY_TYPES = ['billing_country', 'live_pilot_not_allowed'] as const
/** Ärendetyper som gäller ett köp och kan avvisas */
export const PURCHASE_TYPES = [...HOLD_TYPES, 'duplicate_subscription', 'unlinked'] as const
/**
 * Kräver uppmärksamhet (aviseras, kan kvitteras men inte avvisas, spärrar inget): återbetalning/tvist som inte kunde
 * kopplas, och intro_offer_conflict – ett historiskt rabatterat köp av en adress som redan använt erbjudandet
 * (utreds i Stripe; avgör där om rabatten ska tas bort eller köpet återbetalas, kvittera sedan).
 */
export const ATTENTION_TYPES = ['payment_reversal_unknown', 'intro_offer_conflict'] as const
/** Informationshändelser: sparas som historik (belopp), aldrig aviserade, påminda eller beslutade */
export const INFO_TYPES = ['charge.refunded', 'charge.dispute.created', 'charge.dispute.closed'] as const

const list = (types: readonly string[]) => types.map(t => `'${t}'`).join(', ')
/** SQL: raden ska aviseras (inte historiska rader eller informationshändelser, även äldre rader med notify = true) */
export const notifiableSql = (alias = '') => `${alias}notify IS TRUE AND ${alias}type NOT IN (${list(INFO_TYPES)})`
/** SQL: raden kräver ett beslut eller en kvittering (köpärenden och ärenden som kräver uppmärksamhet) */
export const actionableSql = (alias = '') => `${alias}type NOT IN (${list(INFO_TYPES)})`

export function reviewCategory(type: string): 'purchase' | 'attention' | 'info' {
  if ((INFO_TYPES as readonly string[]).includes(type)) return 'info'
  if ((ATTENTION_TYPES as readonly string[]).includes(type)) return 'attention'
  return 'purchase'
}

const ENDED = ['canceled', 'incomplete_expired']

/**
 * SQL-villkor: kontot `userColumn` med aktuellt abonnemang `subColumn` har ett spärrande ärende.
 * - Ohanterat ärende: spärrar alltid.
 * - Avvisat ärende: spärrar tills återbetalning och uppsägning verifierats i Stripe. Därefter spärrar det bara om det
 *   gäller det aktuella abonnemanget eller saknar abonnemangs-id (äldre rader, restriktivt: hela kontot).
 * - Godkänt ärende: spärrar aldrig, men gäller bara sitt abonnemang (nya köp får egna ärenden).
 */
export const reviewHoldSql = (userColumn: string, subColumn: string, onlyRejected = false) =>
  `EXISTS (SELECT 1 FROM billing_reviews r WHERE r.user_id = ${userColumn} AND r.type IN (${HOLD_TYPES.map(t => `'${t}'`).join(', ')})
     AND (${onlyRejected ? 'FALSE' : 'r.decision IS NULL'}
       OR (r.decision = 'rejected' AND (r.stripe_verified_at IS NULL OR r.stripe_subscription_id IS NULL
         OR r.stripe_subscription_id IS NOT DISTINCT FROM ${subColumn}))))`

/** Registrerar ett ärende en gång per Stripe-händelse (idempotent), knutet till abonnemanget när det är känt */
export async function recordReview(client: Pick<PoolClient, 'query'>, eventId: string, type: string, userId: string | null, subscriptionId: string | null): Promise<void> {
  await client.query(
    'INSERT INTO billing_reviews (stripe_event_id, type, user_id, stripe_subscription_id) VALUES ($1, $2, $3, $4) ON CONFLICT (stripe_event_id) DO NOTHING',
    [eventId, type, userId, subscriptionId])
}

/** Okopplad händelse som Stripe fortfarande skickar om: registreras utanför den rullade tillbaka transaktionen */
export async function recordUnlinked(eventId: string, subscriptionId: string | null): Promise<void> {
  if (!pool) return
  console.error('[zoltra] Stripe-händelse kan inte kopplas till ett konto – registrerad för granskning', { event: eventId })
  await recordReview(pool, eventId, 'unlinked', null, subscriptionId)
}

/**
 * Kundens granskningsstatus för gränssnittet (samma regel som spärren): 'rejected' (avvisat köp), 'pending' (köpet
 * granskas), 'paused' (betalplanen pausad efter återbetalning eller tvist) eller null.
 */
export async function customerReviewStatus(userId: string): Promise<'pending' | 'rejected' | 'paused' | null> {
  if (!pool) return null
  const { rows } = await pool.query<{ type: string; decision: string | null }>(
    `SELECT r.type, r.decision FROM billing_reviews r JOIN users u ON u.id = r.user_id LEFT JOIN subscriptions s ON s.user_id = u.id
     WHERE u.id = $1 AND r.type = ANY($2) AND (r.decision IS NULL OR (r.decision = 'rejected' AND (r.stripe_verified_at IS NULL
       OR r.stripe_subscription_id IS NULL OR r.stripe_subscription_id IS NOT DISTINCT FROM s.stripe_subscription_id)))`,
    [userId, HOLD_TYPES])
  if (!rows.length) return null
  if (rows.some(r => r.type !== 'payment_reversed' && r.decision === 'rejected')) return 'rejected'
  if (rows.some(r => r.type !== 'payment_reversed')) return 'pending'
  return 'paused'
}

export interface ReviewRow { id: string; type: string; user_id: string | null; stripe_event_id: string; stripe_subscription_id: string | null; decision: string | null; stripe_verified_at: Date | null }

const LIST_CAP = 500

/** Alla objekt i en Stripe-lista (automatisk paginering). Null om taket nås – underlaget är då ofullständigt. */
async function collect<T>(list: AsyncIterable<T>): Promise<T[] | null> {
  const items: T[] = []
  for await (const item of list) {
    if (items.length >= LIST_CAP) return null
    items.push(item)
  }
  return items
}

const idOf = (v: unknown): string | null => typeof v === 'string' ? v : (v as { id?: string } | null)?.id ?? null

/** Abonnemanget ärendet gäller: sparat på ärendet, annars ur Stripe-händelsen (äldre rader, högst 30 dagar) */
async function reviewSubscription(stripe: Stripe, review: ReviewRow): Promise<string | null> {
  if (review.stripe_subscription_id) return review.stripe_subscription_id
  const event = await stripe.events.retrieve(review.stripe_event_id).catch(() => null)
  const o = (event?.data.object ?? {}) as Record<string, unknown>
  if (o.object === 'subscription') return idOf(o)
  if (o.object === 'checkout.session') return idOf(o.subscription)
  if (o.object === 'invoice') {
    const details = (o.parent as { subscription_details?: { subscription?: unknown } } | null)?.subscription_details
    return idOf(details?.subscription) ?? idOf(o.subscription)
  }
  return null
}

/** Hur mycket av en debitering som har gått tillbaka till kunden: återbetalt, plus resten om en tvist är förlorad. Null vid öppen tvist. */
async function returnedAmount(stripe: Stripe, charge: Stripe.Charge): Promise<number | null> {
  let returned = charge.amount_refunded ?? 0
  if (charge.disputed) {
    const disputes = await collect(stripe.disputes.list({ charge: charge.id, limit: 100 }))
    if (!disputes) return null
    if (disputes.some(d => !['won', 'lost'].includes(d.status))) return null
    if (disputes.some(d => d.status === 'lost')) returned = charge.amount
  }
  return returned
}

/**
 * Har ett avvisat köp återbetalats och sagts upp i Stripe? Kontrolleras via Stripes API, aldrig på administratörens ord,
 * för abonnemanget som ärendet gäller:
 * - abonnemanget har upphört och tillhör kontots Stripe-kund;
 * - varje betald faktura: varje betalning (debitering) är helt återbetald eller förlorad i tvist, och betalningarna
 *   täcker det fakturerade beloppet. Öppna tvister, krediteringar utanför Stripe, okända betalningstyper och listor
 *   som når taket avvisas (osäkert underlag).
 * Returnerar null om allt stämmer, annars en orsak (utan personuppgifter). Ändrar ingenting i Stripe.
 */
export async function stripeRefundProblem(stripe: Stripe, client: Pick<PoolClient, 'query'>, review: ReviewRow): Promise<string | null> {
  const subId = await reviewSubscription(stripe, review)
  if (!subId) return 'abonnemanget kunde inte fastställas – kontrollera manuellt'
  const sub = await stripe.subscriptions.retrieve(subId)
  if (!ENDED.includes(sub.status)) return 'abonnemanget är inte uppsagt'
  const owner = await customerProblem(client, review, sub)
  if (owner) return owner
  const walked = await subscriptionCharges(stripe, subId)
  if (typeof walked === 'string') return walked
  for (const { charges } of walked) {
    for (const c of charges) {
      if (c.returned === null) return 'en tvist är inte avgjord'
      if (c.returned < c.amount) return 'alla betalningar är inte helt återbetalda'
    }
  }
  return null
}

/**
 * Får ett payment_reversed-ärende godkännas (förmånerna återaktiveras)? Bara med verifierad grund i Stripe för hela
 * abonnemanget, inte bara den senaste fakturan:
 * - ingen debitering på abonnemangets betalda fakturor är helt återbetald eller förlorad i tvist, och ingen tvist är
 *   öppen (en senare betald faktura kan alltså aldrig väga upp en äldre återbetalning eller tvist);
 * - debiteringen i ärendets egen händelse (när Stripe fortfarande har den) finns bland abonnemangets debiteringar.
 * En full återbetalning kan därmed aldrig godkännas. Null om godkännandet är grundat, annars en orsak.
 */
export async function reversalApprovalProblem(stripe: Stripe, client: Pick<PoolClient, 'query'>, review: ReviewRow): Promise<string | null> {
  if (!review.stripe_subscription_id) return 'abonnemanget saknas – kan inte godkännas'
  const sub = await stripe.subscriptions.retrieve(review.stripe_subscription_id)
  const owner = await customerProblem(client, review, sub)
  if (owner) return owner
  const walked = await subscriptionCharges(stripe, review.stripe_subscription_id)
  if (typeof walked === 'string') return walked
  const charges = walked.flatMap(w => w.charges)
  if (!charges.length) return 'ingen betald faktura hittades'
  if (charges.some(c => c.returned === null)) return 'en tvist är inte avgjord'
  if (charges.some(c => (c.returned ?? 0) >= c.amount)) return 'en betalning på abonnemanget är helt återbetald eller förlorad i tvist'
  const own = await reviewChargeId(stripe, review)
  if (own && !charges.some(c => c.id === own)) return 'betalningen i ärendet finns inte bland abonnemangets betalningar'
  return null
}

/** Debiteringen som ärendets händelse gäller (charge.refunded eller charge.dispute.*), om Stripe fortfarande har händelsen */
async function reviewChargeId(stripe: Stripe, review: ReviewRow): Promise<string | null> {
  const event = await stripe.events.retrieve(review.stripe_event_id).catch(() => null)
  const o = (event?.data.object ?? {}) as Record<string, unknown>
  if (o.object === 'charge') return idOf(o)
  if (o.object === 'dispute') return idOf(o.charge)
  return null
}

async function customerProblem(client: Pick<PoolClient, 'query'>, review: ReviewRow, sub: Stripe.Subscription): Promise<string | null> {
  if (!review.user_id) return null
  const { rows } = await client.query<{ stripe_customer_id: string | null }>('SELECT stripe_customer_id FROM subscriptions WHERE user_id = $1', [review.user_id])
  return rows[0]?.stripe_customer_id && rows[0].stripe_customer_id !== idOf(sub.customer) ? 'abonnemanget tillhör en annan Stripe-kund' : null
}

/**
 * Alla betalda fakturor för abonnemanget med varje debitering och hur mycket som gått tillbaka till kunden (null vid
 * öppen tvist). Paginerat med tak; osäkert eller ofullständigt underlag ger en orsak (sträng) i stället.
 */
async function subscriptionCharges(stripe: Stripe, subId: string): Promise<{ created: number; charges: { id: string; amount: number; returned: number | null }[] }[] | string> {
  const invoices = await collect(stripe.invoices.list({ subscription: subId, limit: 100 }))
  if (!invoices) return 'för många fakturor – kontrollera manuellt'
  const result: { created: number; charges: { id: string; amount: number; returned: number | null }[] }[] = []
  for (const invoice of invoices.filter(i => (i.amount_paid ?? 0) > 0)) {
    const credits = await collect(stripe.creditNotes.list({ invoice: invoice.id!, limit: 100 }))
    if (!credits) return 'för många kreditnotor – kontrollera manuellt'
    if (credits.some(c => c.status !== 'void' && (c.out_of_band_amount ?? 0) > 0)) return 'kreditering utanför Stripe kan inte verifieras'
    const payments = await collect(stripe.invoicePayments.list({ invoice: invoice.id!, limit: 100 }))
    if (!payments) return 'för många betalningar – kontrollera manuellt'
    const charges: { id: string; amount: number; returned: number | null }[] = []
    let covered = 0
    for (const payment of payments.filter(p => p.status === 'paid')) {
      let chargeId: string | null = null
      if (payment.payment.type === 'charge') chargeId = idOf(payment.payment.charge)
      else if (payment.payment.type === 'payment_intent') {
        const intent = await stripe.paymentIntents.retrieve(idOf(payment.payment.payment_intent)!)
        chargeId = idOf(intent.latest_charge)
      }
      if (!chargeId) return 'en betalning kunde inte kopplas till en debitering'
      const charge = await stripe.charges.retrieve(chargeId)
      charges.push({ id: charge.id, amount: charge.amount, returned: await returnedAmount(stripe, charge) })
      covered += payment.amount_paid ?? charge.amount
    }
    if (covered < (invoice.amount_paid ?? 0)) return 'betalningarna för en faktura kunde inte kontrolleras fullt ut'
    result.push({ created: invoice.created ?? 0, charges })
  }
  return result
}
