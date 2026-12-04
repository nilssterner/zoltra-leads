import type Stripe from 'stripe'

// Återbetalningar och tvister (charge.refunded, charge.dispute.created/closed). Kopplingen till abonnemanget hämtas
// från Stripe INNAN webhookens databastransaktion (inga Stripe-anrop medan rader är låsta).
// - Partiell återbetalning och vunnen tvist: bara historik, inga Stripe-anrop.
// - Full återbetalning (eller okänt belopp, fail-closed), öppnad tvist och förlorad tvist: "reversed". Kopplas till
//   exakt ett abonnemang via debitering → fakturabetalning → faktura. Kan kopplingen inte fastställas säkert
//   (ingen eller flera fakturor, fel kund) blir resolved false: utredning manuellt, ingen spärr av ett godtyckligt
//   abonnemang.

export const REVERSAL_EVENTS = ['charge.refunded', 'charge.dispute.created', 'charge.dispute.closed']

export interface ChargeContext {
  reversed: boolean
  resolved: boolean
  customerId: string | null
  subscriptionId: string | null
  /** Abonnemangets läge i Stripe: true = avslutat, false = levande (aktivt, obetalt m.m.), null = okänt */
  subscriptionEnded: boolean | null
  amount: number | null
  currency: string | null
}

const idOf = (v: unknown): string | null => typeof v === 'string' ? v : (v as { id?: string } | null)?.id ?? null
const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null

export class ChargeLookupError extends Error {}

function isReversed(event: Stripe.Event, o: Record<string, unknown>): boolean {
  if (event.type === 'charge.refunded') {
    const amount = num(o.amount)
    return amount === null || (num(o.amount_refunded) ?? 0) >= amount
  }
  if (event.type === 'charge.dispute.created') return true
  return o.status === 'lost'
}

/** Kopplar händelsen till abonnemang och kund. Kastar ChargeLookupError om Stripe inte svarar (nytt försök). */
export async function resolveChargeContext(stripe: Stripe | null, event: Stripe.Event): Promise<ChargeContext> {
  const o = event.data.object as unknown as Record<string, unknown>
  const isCharge = event.type === 'charge.refunded'
  const base: ChargeContext = {
    reversed: isReversed(event, o), resolved: false, customerId: isCharge ? idOf(o.customer) : null, subscriptionId: null, subscriptionEnded: null,
    amount: isCharge ? num(o.amount_refunded) ?? num(o.amount) : num(o.amount), currency: typeof o.currency === 'string' ? o.currency : null,
  }
  if (!base.reversed || !stripe) return base
  try {
    const charge = (isCharge ? o : await stripe.charges.retrieve(idOf(o.charge) ?? '')) as unknown as Record<string, unknown>
    const customerId = idOf(charge.customer)
    const intent = idOf(charge.payment_intent)
    // Abonnemangsfakturor betalas via PaymentIntent; utan den kan fakturan inte fastställas säkert
    if (!intent || !customerId) return { ...base, customerId }
    const payments = await stripe.invoicePayments.list({ payment: { type: 'payment_intent', payment_intent: intent }, limit: 10 })
    const invoices = Array.from(new Set(payments.data.map(p => idOf(p.invoice)).filter((i): i is string => Boolean(i))))
    if (invoices.length !== 1 || payments.has_more) return { ...base, customerId }
    const invoice = await stripe.invoices.retrieve(invoices[0])
    const details = (invoice.parent as { subscription_details?: { subscription?: unknown } } | null)?.subscription_details
    const subscriptionId = idOf(details?.subscription) ?? idOf((invoice as unknown as { subscription?: unknown }).subscription)
    const resolved = Boolean(subscriptionId) && idOf(invoice.customer) === customerId
    if (!resolved) return { ...base, customerId }
    // Abonnemangets läge avgör om det är ett nytt köp (levande) eller ett tidigare (avslutat). Okänt läge: null.
    const sub = await stripe.subscriptions.retrieve(subscriptionId!).catch(() => null)
    const subscriptionEnded = sub && idOf(sub.customer) === customerId ? ['canceled', 'incomplete_expired'].includes(sub.status) : null
    return { ...base, customerId, subscriptionId, subscriptionEnded, resolved }
  } catch (err) {
    throw new ChargeLookupError((err as Error)?.constructor?.name ?? 'Error')
  }
}
