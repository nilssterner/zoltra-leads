import { createHash, createHmac } from 'crypto'
import { NextResponse } from 'next/server'
import { queryOne } from '@/lib/db'
import { PLANS, Plan, PlanId, DEFAULT_PLAN_ID, CREDIT_COSTS } from '@/lib/plans'
import { UserQuota } from '@/lib/quota'
import { paidPlanAvailable, stripeUserAllowed } from '@/lib/billing/config'
import { reviewHoldSql } from '@/lib/billing/reviews'

// Krediter och gränser per användarkonto (tabellerna subscriptions, usage_counters, free_credit_claims).
// Krediterna reserveras atomärt INNAN ett kostsamt anrop görs och återförs vid tekniska fel.
// Databasfel kastas vidare – anroparen ska då neka anropet (se serviceUnavailable).

export type Operation = 'leadSearch' | 'emailGeneration' | 'send'

interface Deltas { credits: number; leads: number; generations: number; sends: number }

const DELTAS: Record<Operation, Deltas> = {
  leadSearch: { credits: CREDIT_COSTS.leadSearch, leads: 1, generations: 0, sends: 0 },
  emailGeneration: { credits: CREDIT_COSTS.emailGeneration, leads: 0, generations: 1, sends: 0 },
  send: { credits: 0, leads: 0, generations: 0, sends: 1 },
}

const ACTIVE_STATUSES = ['active', 'trialing']
// Stripe drar betalningen för en förnyelse ungefär en timme efter att den nya perioden börjat. Under högst så här
// lång tid behåller kunden planen när föregående period var betald, men bara med föregående periods kvarvarande
// krediter – den nya periodens krediter ges först när betalningen är bekräftad. Misslyckas betalningen blir
// status past_due (Free).
const RENEWAL_GRACE_MS = 24 * 60 * 60 * 1000
// Föregående periods förbrukning söks inom så här lång tid före den nya periodens start (månadsabonnemang)
const PREVIOUS_PERIOD_LOOKBACK_MS = 35 * 24 * 60 * 60 * 1000

/** Free-krediterna har en enda period som aldrig återställs. */
const ONE_TIME_PERIOD = new Date(0)

interface UsageRow {
  credits_used: number
  leads_used: number
  generations_used: number
  sends_used: number
}

export interface UserPlan {
  plan: Plan
  periodStart: Date
  /** Krediter i perioden. Free: 0 om gratiskrediterna redan tagits av ett annat konto. */
  creditsLimit: number
}

export interface Reservation {
  userId: string
  operation: Operation
  periodStart: Date
}

export type QuotaResult =
  | { ok: true; reservation: Reservation; quota: UserQuota }
  | { ok: false; error: string }

// ─── Free-krediter en gång per person ──────────────────────────────────────

/**
 * Normaliserar e-postadressen så att enkla varianter av samma adress räknas som en:
 * gemener, utan "+tagg", och utan punkter för Gmail. Hindrar inte alla dubbelkonton.
 */
export function normalizeEmail(email: string): string {
  const [rawLocal = '', rawDomain = ''] = email.trim().toLowerCase().split('@')
  const domain = rawDomain === 'googlemail.com' ? 'gmail.com' : rawDomain
  let local = rawLocal.split('+')[0]
  if (domain === 'gmail.com') local = local.replace(/\./g, '')
  return `${local}@${domain}`
}

/**
 * Registrerar att kontot tar Free-krediterna för sin normaliserade e-postadress.
 * Endast det första kontot per adress får dem; registreringen finns kvar även om kontot raderas.
 */
/**
 * HMAC-SHA256 av den normaliserade adressen med en hemlig nyckel (ZOLTRA_EMAIL_HASH_KEY, annars
 * BETTER_AUTH_SECRET). Utan nyckeln går hashen inte att jämföra mot listor med kända adresser.
 * Byts nyckeln kan tidigare konton få gratiskrediter igen.
 */
export function freeCreditEmailHash(email: string): string {
  const key = process.env.ZOLTRA_EMAIL_HASH_KEY || process.env.BETTER_AUTH_SECRET
  if (!key) throw new Error('Nyckel för e-posthash saknas')
  return `h1:${createHmac('sha256', key).update(normalizeEmail(email)).digest('hex')}`
}

async function claimFreeCredits(userId: string, email: string): Promise<boolean> {
  const emailHash = freeCreditEmailHash(email)
  // Äldre rader med osaltad SHA-256 uppgraderas till HMAC när adressen används igen
  const legacyHash = createHash('sha256').update(normalizeEmail(email)).digest('hex')
  await queryOne(
    `UPDATE free_credit_claims SET email_hash = $1
     WHERE email_hash = $2 AND NOT EXISTS (SELECT 1 FROM free_credit_claims WHERE email_hash = $1)`,
    [emailHash, legacyHash]
  )
  const row = await queryOne<{ user_id: string }>(
    `WITH claimed AS (
       INSERT INTO free_credit_claims (email_hash, user_id) VALUES ($1, $2)
       ON CONFLICT (email_hash) DO NOTHING RETURNING user_id
     )
     SELECT user_id FROM claimed
     UNION ALL SELECT user_id FROM free_credit_claims WHERE email_hash = $1
     LIMIT 1`,
    [emailHash, userId]
  )
  return row?.user_id === userId
}

// ─── Plan ──────────────────────────────────────────────────────────────────

/**
 * Användarens gällande plan. En betalplan gäller bara om den är aktiverad i konfigurationen
 * och abonnemanget i databasen är aktivt med en pågående betald period (satt av servern, t.ex.
 * Stripe-webhooks). Allt annat ger Free.
 */
export async function getUserPlan(userId: string): Promise<UserPlan> {
  const row = await queryOne<{
    email: string; plan_id: string | null; status: string | null
    current_period_start: Date | null; current_period_end: Date | null
    stripe_subscription_id: string | null; paid_through: Date | null; paid_plan_id: string | null; review_hold: boolean
  }>(
    `SELECT u.email, s.plan_id, s.status, s.current_period_start, s.current_period_end, s.stripe_subscription_id, s.paid_through, s.paid_plan_id,
       ${reviewHoldSql('u.id', 's.stripe_subscription_id')} AS review_hold
     FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id
     WHERE u.id = $1`,
    [userId]
  )
  if (!row) throw new Error('Användaren finns inte')

  const subscribed = row.plan_id && row.plan_id in PLANS ? PLANS[row.plan_id as PlanId] : null
  // Stripe: en uppgradering gäller först när den är betald – den lägre av abonnemangets och den betalda planen
  const paidPlan = row.stripe_subscription_id && row.paid_plan_id && row.paid_plan_id in PLANS ? PLANS[row.paid_plan_id as PlanId] : null
  // Stripe-abonnemang utan känd betald plan (t.ex. faktura utan igenkänt pris) ger ingen betalplan
  const candidate = row.stripe_subscription_id && !paidPlan ? null
    : subscribed && paidPlan && paidPlan.limits.credits < subscribed.limits.credits ? paidPlan : subscribed
  const paidAndActive = candidate
    && candidate.id !== DEFAULT_PLAN_ID
    // Pilotfas i liveläge: betalplanen gäller bara tillåtna användare (stripeUserAllowed)
    && (candidate.enabled || (paidPlanAvailable(candidate.id) && stripeUserAllowed(userId)))
    // Granskning: ett spärrande ärende som inte uttryckligen godkänts (även avvisat) ger inga betalda förmåner,
    // oavsett betald period – även för framtida perioder
    && !(row.stripe_subscription_id && row.review_hold)
    && ACTIVE_STATUSES.includes(row.status ?? '')
    // Stripe-abonnemang: perioden måste vara betald (invoice.paid), inte bara påbörjad
    && (!row.stripe_subscription_id || (row.paid_through != null && (
      new Date(row.paid_through).getTime() >= new Date(row.current_period_end!).getTime()
      // Förnyelse som inte hunnit betalas: föregående period betald fram till den nya periodens start
      || (new Date(row.paid_through).getTime() >= new Date(row.current_period_start!).getTime()
        && Date.now() < new Date(row.current_period_start!).getTime() + RENEWAL_GRACE_MS)
    )))
    && row.current_period_start
    && row.current_period_end
    && new Date(row.current_period_end).getTime() > Date.now()

  if (paidAndActive) {
    const periodStart = new Date(row.current_period_start!)
    // Förnyelse som ännu inte är betald (respitperioden): förbrukningen räknas mot föregående period
    const renewalPending = row.stripe_subscription_id != null
      && new Date(row.paid_through!).getTime() < new Date(row.current_period_end!).getTime()
    return {
      plan: candidate,
      periodStart: renewalPending ? await previousPeriodStart(userId, periodStart) : periodStart,
      creditsLimit: candidate.limits.credits,
    }
  }

  const free = PLANS[DEFAULT_PLAN_ID]
  const eligible = await claimFreeCredits(userId, row.email)
  return { plan: free, periodStart: ONE_TIME_PERIOD, creditsLimit: eligible ? free.limits.credits : 0 }
}

/** Föregående betalperiods förbrukningsrad. Saknas den (ingen förbrukning då) används en egen rad strax före den nya perioden. */
async function previousPeriodStart(userId: string, current: Date): Promise<Date> {
  const row = await queryOne<{ period_start: Date }>(
    `SELECT period_start FROM usage_counters WHERE user_id = $1 AND period_start < $2 AND period_start >= $3
     ORDER BY period_start DESC LIMIT 1`,
    [userId, current, new Date(current.getTime() - PREVIOUS_PERIOD_LOOKBACK_MS)]
  )
  return row ? new Date(row.period_start) : new Date(current.getTime() - 1)
}

// ─── Förbrukning ───────────────────────────────────────────────────────────

async function usageRow(userId: string, periodStart: Date): Promise<UsageRow | null> {
  return queryOne<UsageRow>(
    'SELECT credits_used, leads_used, generations_used, sends_used FROM usage_counters WHERE user_id = $1 AND period_start = $2',
    [userId, periodStart]
  )
}

function toUserQuota({ plan, creditsLimit }: UserPlan, row: UsageRow | null): UserQuota {
  return {
    planId: plan.id,
    creditsUsed: row?.credits_used ?? 0,
    creditsLimit,
    leadSearchesUsed: row?.leads_used ?? 0,
    leadSearchesLimit: plan.limits.leadSearches,
  }
}

const creditWord = (n: number) => (n === 1 ? 'kredit' : 'krediter')

/** Begripligt svenskt meddelande när en operation inte ryms. Null om den ryms. */
function denialReason(operation: Operation, userPlan: UserPlan, row: UsageRow | null): string | null {
  const { plan, creditsLimit } = userPlan
  const d = DELTAS[operation]
  const used = { credits: row?.credits_used ?? 0, leads: row?.leads_used ?? 0, sends: row?.sends_used ?? 0 }

  if (operation === 'send') {
    return used.sends + 1 > plan.limits.sends ? `Du har använt periodens ${plan.limits.sends} utskick.` : null
  }
  if (d.leads && used.leads + d.leads > plan.limits.leadSearches) {
    const period = plan.isOneTime ? '' : ' den här perioden'
    return `Du har gjort alla ${plan.limits.leadSearches} leadsökningar som ingår i ${plan.name}${period}. `
      + 'Du kan fortfarande skapa mejlförslag om du har krediter kvar.'
  }
  if (used.credits + d.credits > creditsLimit) {
    const left = Math.max(0, creditsLimit - used.credits)
    if (left > 0) {
      const hint = operation === 'leadSearch' ? ` Du kan fortfarande skapa mejlförslag (${CREDIT_COSTS.emailGeneration} kredit).` : ''
      return `Det här kostar ${d.credits} ${creditWord(d.credits)}, men du har bara ${left} ${creditWord(left)} kvar.${hint}`
    }
    if (!plan.isOneTime) return 'Dina krediter för den här perioden är slut. Nya krediter kommer när nästa betalda period börjar.'
    if (creditsLimit === 0) return 'Gratiskrediterna har redan använts för den här e-postadressen.'
    return 'Dina krediter är slut. Free-planens krediter är engångskrediter och fylls inte på.'
  }
  return null
}

/** Förhandskontroll utan reservation, t.ex. innan billiga förberedande anrop. Ej atomär. */
export async function checkAvailable(userId: string, operation: Operation): Promise<{ ok: true; userPlan: UserPlan } | { ok: false; error: string }> {
  const userPlan = await getUserPlan(userId)
  const reason = denialReason(operation, userPlan, await usageRow(userId, userPlan.periodStart))
  return reason ? { ok: false, error: reason } : { ok: true, userPlan }
}

/**
 * Reserverar krediter (och sökning/utskick) atomärt i en enda SQL-sats. Lyckas bara om
 * ALLA gränser håller efter avdraget – samtidiga anrop kan aldrig tillsammans överskrida dem.
 */
export async function reserveUsage(userId: string, operation: Operation, userPlan?: UserPlan): Promise<QuotaResult> {
  const up = userPlan ?? await getUserPlan(userId)
  const d = DELTAS[operation]
  const limits = { credits: up.creditsLimit, leads: up.plan.limits.leadSearches, sends: up.plan.limits.sends }
  const fitsAtAll = d.credits <= limits.credits && d.leads <= limits.leads && d.sends <= limits.sends

  const row = fitsAtAll
    ? await queryOne<UsageRow>(
        `INSERT INTO usage_counters (user_id, period_start, credits_used, leads_used, generations_used, sends_used)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, period_start) DO UPDATE SET
           credits_used     = usage_counters.credits_used + $3,
           leads_used       = usage_counters.leads_used + $4,
           generations_used = usage_counters.generations_used + $5,
           sends_used       = usage_counters.sends_used + $6,
           updated_at       = NOW()
         WHERE usage_counters.credits_used + $3 <= $7
           AND usage_counters.leads_used + $4 <= $8
           AND usage_counters.sends_used + $6 <= $9
         RETURNING credits_used, leads_used, generations_used, sends_used`,
        [userId, up.periodStart, d.credits, d.leads, d.generations, d.sends, limits.credits, limits.leads, limits.sends]
      )
    : null

  if (!row) {
    const reason = denialReason(operation, up, await usageRow(userId, up.periodStart))
    return { ok: false, error: reason ?? 'Det gick inte att reservera krediter. Försök igen.' }
  }
  return { ok: true, reservation: { userId, operation, periodStart: up.periodStart }, quota: toUserQuota(up, row) }
}

/**
 * Återför en reservation (samma rad och period som reservationen). Fel loggas men kastas inte.
 * Returnerar true först när databasen bekräftat återföringen. Anroparen ansvarar för att återföra högst en gång
 * per reservation – återföringen är ett avdrag, inte knuten till ett reservations-id.
 */
export async function refundUsage({ userId, operation, periodStart }: Reservation): Promise<boolean> {
  const d = DELTAS[operation]
  const row = await queryOne<{ credits_used: number }>(
    `UPDATE usage_counters SET
       credits_used     = GREATEST(credits_used - $3, 0),
       leads_used       = GREATEST(leads_used - $4, 0),
       generations_used = GREATEST(generations_used - $5, 0),
       sends_used       = GREATEST(sends_used - $6, 0),
       updated_at       = NOW()
     WHERE user_id = $1 AND period_start = $2
     RETURNING credits_used`,
    [userId, periodStart, d.credits, d.leads, d.generations, d.sends]
  ).catch(err => { console.error('[zoltra] Kunde inte återföra krediter:', err); return undefined })
  if (row === null) console.error('[zoltra] Kunde inte återföra krediter: förbrukningsraden saknas', { operation })
  return row != null
}

/** Aktuell plan, krediter och sökningar för visning. */
export async function getUserQuota(userId: string): Promise<UserQuota> {
  const userPlan = await getUserPlan(userId)
  return toUserQuota(userPlan, await usageRow(userId, userPlan.periodStart))
}

/** Planen läses från databasen. Returnerar ett nekande svar, eller null om uppföljningssekvenser ingår. */
export async function followUpPlanCheck(userId: string): Promise<NextResponse | null> {
  const userPlan = await getUserPlan(userId).catch(() => null)
  if (!userPlan) return serviceUnavailable()
  const { plan } = userPlan
  if (!plan.canAutoFollowUp) {
    return NextResponse.json({ error: `Uppföljningssekvenser ingår inte i ${plan.name}-planen.` }, { status: 402 })
  }
  return null
}

/** Svar när databasen inte kan nås: kostsamma anrop nekas. */
export function serviceUnavailable(extra: Record<string, unknown> = {}) {
  return NextResponse.json(
    { ...extra, error: 'Tjänsten är tillfälligt otillgänglig. Försök igen om en stund.' },
    { status: 503 }
  )
}
