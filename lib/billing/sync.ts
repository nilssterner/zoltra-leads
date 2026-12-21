import type Stripe from 'stripe'
import { processStripeEvent, HANDLED_EVENT_TYPES, RetryLaterError, type EventResult } from '@/lib/billing/webhook'
import { eventModeAllowed } from '@/lib/billing/config'

// Hämtar Stripe-händelser som webhooken inte tog emot (t.ex. när `stripe listen` inte körde) och tillämpar
// dem med SAMMA logik som webhooken. Händelserna hämtas autentiserat från Stripes API och är därför äkta.
// Idempotent: händelser som redan är hanterade (stripe_events) hoppas över. Stripe sparar händelser i 30 dagar.

const HOUR_S = 60 * 60
// Stripe sparar händelser i 30 dagar; äldre kan inte hämtas
const MAX_LOOKBACK_S = 30 * 24 * HOUR_S

/**
 * Varifrån en användares synkronisering ska hämta händelser. Normalt de senaste 2 timmarna (retur från Stripe).
 * Ser ett pågående abonnemang förfallet ut (betald period eller abonnemangsperiod har passerat) kan en förnyelse
 * ha missats: då hämtas händelser från strax före periodens slut, så att förnyelsens faktura kommer med.
 */
export function syncWindowStart(nowUnix: number, sub: { status: string | null; paidThrough: Date | null; periodEnd: Date | null } | null): number {
  const recent = nowUnix - 2 * HOUR_S
  if (!sub || ['canceled', 'incomplete_expired'].includes(sub.status ?? '')) return recent
  const ends = [sub.paidThrough, sub.periodEnd].filter((d): d is Date => d != null).map(d => Math.floor(new Date(d).getTime() / 1000))
  const earliest = Math.min(...ends)
  if (!ends.length || earliest > nowUnix) return recent
  return Math.max(nowUnix - MAX_LOOKBACK_S, Math.min(recent, earliest - 24 * HOUR_S))
}

export async function syncStripeEvents(stripe: Stripe, sinceUnix: number): Promise<Record<EventResult | 'retry_later', number>> {
  const events: Stripe.Event[] = []
  for await (const event of stripe.events.list({ created: { gte: sinceUnix }, types: [...HANDLED_EVENT_TYPES], limit: 100 })) {
    events.push(event)
  }
  // Äldst först, så att felordningsskyddet fungerar som vid vanlig leverans
  events.sort((a, b) => a.created - b.created)
  const result = { processed: 0, duplicate: 0, ignored: 0, retry_later: 0 }
  for (const event of events) {
    // Samma regel som webhooken: livehändelser bara i produktion med ZOLTRA_STRIPE_LIVE=1, testhändelser aldrig där
    if (!eventModeAllowed(event.livemode)) continue
    try {
      result[await processStripeEvent(event)]++
    } catch (err) {
      if (!(err instanceof RetryLaterError)) throw err
      result.retry_later++
    }
  }
  return result
}
