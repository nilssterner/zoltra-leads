import type Stripe from 'stripe'
import type { PoolClient } from 'pg'
import { pool } from '@/lib/db'
import { planForPrice, stripeUserAllowed } from '@/lib/billing/config'
import { HOLD_TYPES, recordReview, recordUnlinked } from '@/lib/billing/reviews'
import { ChargeLookupError, REVERSAL_EVENTS, resolveChargeContext, type ChargeContext } from '@/lib/billing/reversals'
import { getStripe } from '@/lib/billing/config'
import { PLANS } from '@/lib/plans'
import { redeemIntroOffer } from '@/lib/billing/introOffer'

// Tillämpar VERIFIERADE Stripe-händelser på abonnemanget. Anropas bara efter signaturkontroll.
// - Idempotent: varje händelse-id registreras i stripe_events i samma transaktion som ändringen.
//   Samtidiga dubbletter väntar på primärnyckeln och blir "duplicate".
// - Felordning: abonnemangsraden låses och händelser äldre än den senast tillämpade ignoreras.
//   Händelser som inte kan kopplas till ett konto ännu kastar fel, så att Stripe försöker igen.
// - Krediter: en betalplan gäller bara när perioden är betald (paid_through ≥ periodens slut, se lib/usage.ts).
//   Förbrukningen räknas per period (usage_counters.period_start), så nya krediter ges högst en gång per period.

export type EventResult = 'processed' | 'duplicate' | 'ignored'

export class RetryLaterError extends Error {}
/** Återbetalning/tvist för ett abonnemang som ännu inte kan avgöras som aktuellt eller tidigare (nytt köp ej kopplat) */
class PendingLinkError extends RetryLaterError {
  constructor(readonly userId: string) { super('Abonnemanget är inte kopplat till kontot ännu') }
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? v as Obj : {})
const idOf = (v: unknown): string | null => (typeof v === 'string' ? v : typeof obj(v).id === 'string' ? obj(v).id as string : null)
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)

interface SubscriptionRow {
  user_id: string
  stripe_customer_id: string | null
  stripe_subscription_id: string | null
  status: string
  stripe_event_at: string | null
}

const ENDED = ['canceled', 'incomplete_expired']

async function lockByCustomer(client: PoolClient, customerId: string | null): Promise<SubscriptionRow | null> {
  if (!customerId) return null
  const { rows } = await client.query<SubscriptionRow>(
    'SELECT user_id, stripe_customer_id, stripe_subscription_id, status, stripe_event_at FROM subscriptions WHERE stripe_customer_id = $1 FOR UPDATE',
    [customerId]
  )
  return rows[0] ?? null
}

/** Kopplar kund till konto via metadata som Zoltra själv satte vid Checkout (händelsen är verifierad). */
async function lockByMetadataUser(client: PoolClient, userId: unknown, customerId: string | null): Promise<SubscriptionRow | null> {
  if (typeof userId !== 'string' || !customerId) return null
  const { rows } = await client.query<SubscriptionRow>(
    `UPDATE subscriptions SET stripe_customer_id = $2, updated_at = NOW()
     WHERE user_id = $1 AND (stripe_customer_id IS NULL OR stripe_customer_id = $2)
     RETURNING user_id, stripe_customer_id, stripe_subscription_id, status, stripe_event_at`,
    [userId, customerId]
  )
  return rows[0] ?? null
}

async function checkoutCompleted(client: PoolClient, event: Stripe.Event, session: Obj): Promise<EventResult> {
  if (session.mode !== 'subscription') return 'ignored'
  const customerId = idOf(session.customer)
  const row = await lockByCustomer(client, customerId) ?? await lockByMetadataUser(client, session.client_reference_id, customerId)
  if (!row || row.user_id !== session.client_reference_id) {
    // Kunden tillhör ett annat konto: koppla aldrig om (ingen delning av abonnemang)
    console.error('[zoltra] Checkout kunde inte kopplas till kontot', { session: session.id })
    await recordReview(client, event.id, 'unlinked', null, idOf(session.subscription))
    return 'ignored'
  }
  // Status och period sätts av abonnemangs- och fakturahändelserna
  // Nytt abonnemang efter ett som har upphört: den betalda perioden och planen från det gamla följer aldrig med
  await client.query(
    `UPDATE subscriptions SET stripe_subscription_id = COALESCE($2, stripe_subscription_id),
       ${RESET_PAID_ON_SWITCH('$2')}, updated_at = NOW()
     WHERE user_id = $1 AND (stripe_subscription_id IS NULL OR status = ANY($3))`,
    [row.user_id, idOf(session.subscription), ENDED]
  )
  // Endast svenska företag: avvikande eller saknat faktureringsland registreras för manuell kontroll. Förmånerna
  // hålls inne av fakturahändelserna (invoicePaid) tills avvikelsen är hanterad. Ingen automatisk återbetalning.
  const country = obj(obj(session.customer_details).address).country
  if (country !== 'SE') await recordCountryReview(client, event.id, row.user_id, idOf(session.subscription))
  // Rabatterad Checkout (Zoltras egen metadata): erbjudandet är utnyttjat från händelsens tidpunkt
  if (obj(session.metadata).introOffer === '1') await redeemIntroOffer(client, row.user_id, event.created, event.id)
  return 'processed'
}

async function subscriptionChanged(client: PoolClient, event: Stripe.Event, sub: Obj): Promise<EventResult> {
  const customerId = idOf(sub.customer)
  const row = await lockByCustomer(client, customerId) ?? await lockByMetadataUser(client, obj(sub.metadata).userId, customerId)
  if (!row) throw new RetryLaterError('Abonnemanget kan inte kopplas till ett konto ännu')

  const subId = idOf(sub)
  // Ett annat (äldre eller nyare) abonnemang än det aktuella: byt bara om det aktuella har upphört
  if (row.stripe_subscription_id && row.stripe_subscription_id !== subId && !ENDED.includes(row.status)) {
    // Ett andra abonnemang för samma konto (t.ex. två betalda Checkout-flikar): tillämpas inte utan sparas för
    // manuell uppsägning och återbetalning i Stripe
    if (event.type === 'customer.subscription.created' && !ENDED.includes(String(sub.status))) {
      console.error('[zoltra] Dubbelt abonnemang för samma konto – kräver manuell åtgärd i Stripe', { subscription: subId })
      await recordReview(client, event.id, 'duplicate_subscription', row.user_id, subId)
    }
    return 'ignored'
  }
  // Felordnade händelser: äldre än senast tillämpade ignoreras
  if (row.stripe_subscription_id === subId && row.stripe_event_at && Number(row.stripe_event_at) > event.created) {
    return 'ignored'
  }

  const item = obj((obj(sub.items).data as unknown[] | undefined)?.[0])
  const priceId = idOf(item.price)
  const planId = planForPrice(priceId)
  if (!planId) {
    console.error('[zoltra] Okänt Stripe-pris – abonnemanget ändras inte', { priceId })
    return 'ignored'
  }
  const periodStart = num(item.current_period_start) ?? num(sub.current_period_start)
  const periodEnd = num(item.current_period_end) ?? num(sub.current_period_end)
  const status = event.type === 'customer.subscription.deleted' ? 'canceled' : String(sub.status ?? 'incomplete')
  // Schemalagd uppsägning: Stripe använder cancel_at_period_end eller cancel_at (tidpunkt). Återaktivering nollställer båda.
  const cancelAt = num(sub.cancel_at)
  const cancelScheduled = sub.cancel_at_period_end === true || cancelAt != null

  await client.query(
    `UPDATE subscriptions SET
       plan_id = $2, status = $3, stripe_subscription_id = $4, stripe_price_id = $5, ${RESET_PAID_ON_SWITCH('$4')},
       current_period_start = to_timestamp($6), current_period_end = to_timestamp($7),
       cancel_at_period_end = $8, cancel_at = to_timestamp($10),
       canceled_at = CASE WHEN $3 = 'canceled' THEN NOW() ELSE canceled_at END,
       stripe_event_at = $9, updated_at = NOW()
     WHERE user_id = $1`,
    [row.user_id, planId, status, subId, priceId, periodStart, periodEnd, cancelScheduled, event.created, cancelAt]
  )
  // Pilotfas i Stripe Live: abonnemang för en användare utanför ZOLTRA_STRIPE_LIVE_ALLOWLIST registreras som vanligt
  // (så att uppsägning och återbetalning hanteras korrekt) men ger inga betalda förmåner (lib/usage.ts) och sparas
  // för manuell granskning, en gång per ohanterad avvikelse. Ingen automatisk återbetalning.
  if (event.livemode && !ENDED.includes(status) && !stripeUserAllowed(row.user_id)) await recordPilotReview(client, event.id, row.user_id, subId)
  return 'processed'
}

async function recordPilotReview(client: PoolClient, eventId: string, userId: string, subId: string | null): Promise<void> {
  // Ett ärende per abonnemang
  const { rows } = await client.query(`SELECT 1 FROM billing_reviews WHERE user_id = $1 AND type = 'live_pilot_not_allowed' AND stripe_subscription_id IS NOT DISTINCT FROM $2 LIMIT 1`, [userId, subId])
  if (rows.length) return
  console.error('[zoltra] Live-abonnemang för användare utanför pilotlistan – betalda förmåner ges inte', { event: eventId })
  await client.query(
    `INSERT INTO billing_reviews (stripe_event_id, type, user_id, stripe_subscription_id) VALUES ($1, 'live_pilot_not_allowed', $2, $3) ON CONFLICT (stripe_event_id) DO NOTHING`,
    [eventId, userId, subId])
}

function invoiceSubscriptionId(invoice: Obj): string | null {
  return idOf(obj(obj(invoice.parent).subscription_details).subscription) ?? idOf(invoice.subscription)
}

async function invoicePaid(client: PoolClient, invoice: Obj, eventId: string): Promise<EventResult> {
  const subId = invoiceSubscriptionId(invoice)
  if (!subId) return 'ignored' // inte en abonnemangsfaktura
  const lines = ((obj(invoice.lines).data as unknown[] | undefined) ?? []).map(obj)
  const periodEnd = Math.max(0, ...lines.map(l => num(obj(l.period).end) ?? 0))
  if (!periodEnd) return 'ignored'
  // Betald plan: den med högst krediter bland fakturans debiterade rader (en proraterad uppgradering räknas
  // först när den är betald; krediteringar för oanvänd tid har negativt belopp och räknas inte)
  const paidPlans = lines
    .filter(l => (num(l.amount) ?? 1) > 0)
    .map(l => planForPrice(idOf(obj(obj(l.pricing).price_details).price) ?? idOf(l.price)))
    .filter((p): p is NonNullable<typeof p> => p != null)
    .sort((a, b) => PLANS[b].limits.credits - PLANS[a].limits.credits)
  const { rows } = await client.query<{ user_id: string; paid_through: Date | null; paid_plan_id: string | null }>(
    `SELECT user_id, paid_through, paid_plan_id FROM subscriptions
     WHERE stripe_subscription_id = $1 OR (stripe_customer_id = $2 AND stripe_subscription_id IS NULL) FOR UPDATE`,
    [subId, idOf(invoice.customer)]
  )
  const row = rows[0]
  if (!row) throw new RetryLaterError('Fakturan kan inte kopplas till ett abonnemang ännu')

  // Endast svenska företag: saknat eller annat faktureringsland än SE registreras för manuell granskning. Perioden
  // registreras ändå som betald, men förmånerna spärras centralt (lib/usage.ts) tills ärendet uttryckligen godkänts.
  if (obj(invoice.customer_address).country !== 'SE') await recordCountryReview(client, eventId, row.user_id, subId)

  // Ny period: den betalda planen gäller. Samma period (t.ex. proraterad uppgradering): den högre behålls.
  const invoicePlan = paidPlans[0] ?? null
  const samePeriod = row.paid_through != null && new Date(row.paid_through).getTime() >= periodEnd * 1000
  const current = row.paid_plan_id && row.paid_plan_id in PLANS ? PLANS[row.paid_plan_id as keyof typeof PLANS] : null
  const paidPlanId = !invoicePlan ? row.paid_plan_id
    : samePeriod && current && current.limits.credits > PLANS[invoicePlan].limits.credits ? row.paid_plan_id
    : invoicePlan

  await client.query(
    `UPDATE subscriptions SET paid_plan_id = $2,
       paid_through = GREATEST(COALESCE(paid_through, to_timestamp(0)), to_timestamp($3)),
       last_payment_failed_at = NULL, updated_at = NOW()
     WHERE user_id = $1`,
    [row.user_id, paidPlanId, periodEnd]
  )
  return 'processed'
}

/** Avvikande faktureringsland (endast svenska företag säljs till): registreras en gång per händelse för manuell kontroll */
async function recordCountryReview(client: PoolClient, eventId: string, userId: string, subId: string | null): Promise<void> {
  // Ett ärende per abonnemang: ett godkännande gäller bara det abonnemanget, ett nytt köp får ett eget ärende
  const { rows } = await client.query(
    `SELECT 1 FROM billing_reviews WHERE user_id = $1 AND type = 'billing_country' AND stripe_subscription_id IS NOT DISTINCT FROM $2 LIMIT 1`, [userId, subId])
  if (rows.length) return
  console.error('[zoltra] Köp med faktureringsland utanför Sverige eller utan land – betalda förmåner spärras', { event: eventId })
  await recordReview(client, eventId, 'billing_country', userId, subId)
}

async function invoiceFailed(client: PoolClient, invoice: Obj): Promise<EventResult> {
  const subId = invoiceSubscriptionId(invoice)
  if (!subId) return 'ignored'
  // Status (past_due/unpaid) kommer med customer.subscription.updated; här markeras bara felet för gränssnittet
  await client.query('UPDATE subscriptions SET last_payment_failed_at = NOW(), updated_at = NOW() WHERE stripe_subscription_id = $1', [subId])
  return 'processed'
}

/** Återbetalningar och tvister: sparas för manuell granskning. Krediter och plan ändras inte automatiskt. */
/**
 * Återbetalning eller tvist (kopplingen hämtad före transaktionen, se lib/billing/reversals.ts):
 * - Partiell återbetalning, vunnen tvist eller tidigare abonnemang: historik (händelsetypen, ingen avisering).
 * - Full återbetalning, öppen eller förlorad tvist på kontots AKTUELLA abonnemang: payment_reversed, som spärrar
 *   betalda förmåner (lib/usage.ts) tills ärendet beslutats. Finns redan en spärr för abonnemanget (olöst eller
 *   avvisat ärende) blir händelsen historik – inga dubbla eller motstridiga ärenden för samma betalning.
 * - Kopplingen kunde inte fastställas: payment_reversal_unknown (aviseras, manuell utredning), ingen spärr.
 */
async function recordChargeEvent(client: PoolClient, event: Stripe.Event, ctx: ChargeContext): Promise<EventResult> {
  const row = ctx.customerId ? await lockByCustomer(client, ctx.customerId) : null
  const insert = (type: string, userId: string | null, subId: string | null, notify: boolean) => client.query(
    `INSERT INTO billing_reviews (stripe_event_id, type, user_id, stripe_subscription_id, amount, currency, notify)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (stripe_event_id) DO NOTHING`,
    [event.id, type, userId, subId, ctx.amount, ctx.currency, notify])
  if (!ctx.reversed) { await insert(event.type, row?.user_id ?? null, ctx.subscriptionId, false); return 'processed' }
  if (!ctx.resolved || !row) {
    console.error('[zoltra] Återbetalning eller tvist kunde inte kopplas till ett abonnemang – manuell utredning', { event: event.id })
    await insert('payment_reversal_unknown', row?.user_id ?? null, null, true)
    return 'processed'
  }
  // Tidig händelse (Stripe garanterar ingen ordning): kontot har ännu inget kopplat abonnemang. Kopplingen är verifierad
  // i Stripe (samma kund på debitering och faktura) och det finns inget tidigare abonnemang – spärra direkt.
  if (row.stripe_subscription_id !== null && row.stripe_subscription_id !== ctx.subscriptionId) {
    // Ett avslutat abonnemang i databasen: händelsen kan gälla ett nytt köp som inte kopplats ännu. Stripes läge för
    // händelsens abonnemang (samma, verifierade kund) avgör: levande = det nya köpet, spärras nedan direkt (inget
    // fönster med förmåner när invoice.paid kommer före kopplingen); avslutat = tidigare abonnemang, bara historik;
    // okänt = försök igen. Aktivt abonnemang i databasen: händelsen gäller ett tidigare abonnemang – bara historik.
    if (!ENDED.includes(row.status) || ctx.subscriptionEnded === true) {
      await insert(event.type, row.user_id, ctx.subscriptionId, false)
      return 'processed'
    }
    if (ctx.subscriptionEnded === null) throw new PendingLinkError(row.user_id)
  }
  const { rows: held } = await client.query(
    `SELECT 1 FROM billing_reviews WHERE user_id = $1 AND stripe_subscription_id = $2 AND type = ANY($3)
       AND (decision IS NULL OR decision = 'rejected') LIMIT 1`, [row.user_id, ctx.subscriptionId, HOLD_TYPES])
  if (held.length) { await insert(event.type, row.user_id, ctx.subscriptionId, false); return 'processed' }
  console.error('[zoltra] Full återbetalning eller tvist på aktuellt abonnemang – betalda förmåner spärras', { event: event.id })
  await insert('payment_reversed', row.user_id, ctx.subscriptionId, true)
  return 'processed'
}

/** Händelsetyper som påverkar abonnemang och krediter (samma som webhooken hanterar). */
export const HANDLED_EVENT_TYPES = [
  'checkout.session.completed',
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed',
  'invoice.paid', 'invoice.payment_succeeded', 'invoice.payment_failed',
  'charge.refunded', 'charge.dispute.created', 'charge.dispute.closed',
] as const

async function apply(client: PoolClient, event: Stripe.Event, chargeContext: ChargeContext | null): Promise<EventResult> {
  const o = obj(event.data.object)
  switch (event.type) {
    case 'checkout.session.completed': return checkoutCompleted(client, event, o)
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
    case 'customer.subscription.paused':
    case 'customer.subscription.resumed': return subscriptionChanged(client, event, o)
    case 'invoice.paid':
    case 'invoice.payment_succeeded': return invoicePaid(client, o, event.id)
    case 'invoice.payment_failed': return invoiceFailed(client, o)
    case 'charge.refunded':
    case 'charge.dispute.created':
    case 'charge.dispute.closed': return recordChargeEvent(client, event, chargeContext!)
    default: return 'ignored'
  }
}

const UNLINKED_AFTER_S = 60 * 60

/** Abonnemanget som en händelse gäller, om det framgår */
function eventSubscriptionId(event: Stripe.Event): string | null {
  const o = obj(event.data.object)
  if (o.object === 'subscription') return idOf(o)
  if (o.object === 'invoice') return invoiceSubscriptionId(o)
  return idOf(o.subscription)
}

/**
 * SQL för UPDATE subscriptions: byts abonnemanget mot ett annat (det gamla har upphört) nollställs betald period och
 * betald plan, så att ett avslutat eller återbetalt abonnemang aldrig ger förmåner till det nya. Första kopplingen
 * (stripe_subscription_id NULL) nollställer inte – en faktura kan ha kommit före kopplingen.
 */
function RESET_PAID_ON_SWITCH(newSub: string): string {
  const switched = `stripe_subscription_id IS NOT NULL AND ${newSub}::text IS NOT NULL AND stripe_subscription_id <> ${newSub}::text`
  return `paid_through = CASE WHEN ${switched} THEN NULL ELSE paid_through END,
       paid_plan_id = CASE WHEN ${switched} THEN NULL ELSE paid_plan_id END`
}

export async function processStripeEvent(event: Stripe.Event): Promise<EventResult> {
  if (!pool) throw new Error('Databas ej konfigurerad')
  // Återbetalning/tvist: kopplingen hämtas från Stripe före transaktionen. Svarar Stripe inte görs ett nytt försök;
  // efter en timme registreras händelsen i stället för manuell utredning (ingen spärr).
  let chargeContext: ChargeContext | null = null
  if (REVERSAL_EVENTS.includes(event.type)) {
    try {
      chargeContext = await resolveChargeContext(getStripe(), event)
    } catch (err) {
      if (!(err instanceof ChargeLookupError)) throw err
      if (Date.now() / 1000 - event.created <= UNLINKED_AFTER_S) throw new RetryLaterError('Stripe svarade inte vid koppling av återbetalning/tvist')
      chargeContext = { reversed: true, resolved: false, customerId: null, subscriptionId: null, subscriptionEnded: null, amount: null, currency: null }
    }
  }
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rowCount } = await client.query('INSERT INTO stripe_events (id, type) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [event.id, event.type])
    if (!rowCount) {
      await client.query('ROLLBACK')
      return 'duplicate'
    }
    const result = await apply(client, event, chargeContext)
    await client.query('COMMIT')
    return result
  } catch (err) {
    // Händelsen registreras inte – Stripe skickar den igen
    await client.query('ROLLBACK').catch(() => null)
    // Händelse som fortfarande inte kan kopplas efter en timme: registreras för granskning (idempotent), men
    // tillämpas fortfarande om den kan kopplas vid ett senare försök
    const old = Date.now() / 1000 - event.created > UNLINKED_AFTER_S
    if (err instanceof RetryLaterError && !REVERSAL_EVENTS.includes(event.type) && old) await recordUnlinked(event.id, eventSubscriptionId(event)).catch(() => null)
    // Återbetalning/tvist som fortfarande inte kan avgöras efter en timme: synlig och aviserad för manuell utredning
    // (egen nyckel, så att händelsen ändå tillämpas fullt ut när kopplingen finns). Inget abonnemang spärras här.
    if (err instanceof PendingLinkError && old) await recordReview(pool, `${event.id}:pending`, 'payment_reversal_unknown', err.userId, null).catch(() => null)
    throw err
  } finally {
    client.release()
  }
}
