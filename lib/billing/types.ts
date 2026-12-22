// Delade typer för abonnemangsstatus (klientsäkra – ingen Stripe-kod här).
export interface BillingStatus {
  available: { pro: boolean; pro_max: boolean }
  /** Statusen kunde inte hämtas (server- eller nätverksfel) – inte samma sak som utloggad */
  unavailable?: boolean
  /** Introduktionserbjudandet har upphört: alltid { active: false, eligible: false } */
  introOffer?: { active: boolean; eligible: boolean }
  subscription: {
    /** Planen som faktiskt gäller nu (bestäms av servern) */
    activePlanId: string
    /** Planen i Stripe-abonnemanget, om ett finns */
    stripePlanId: string | null
    status: string | null
    currentPeriodEnd: string | null
    cancelAtPeriodEnd: boolean
    /** När ett uppsagt abonnemang upphör */
    cancelAt?: string | null
    paymentFailed: boolean
    /** Granskning av köpet: betalplanen gäller inte medan det granskas eller om det avvisats */
    review?: 'pending' | 'rejected' | 'paused' | null
    canManage: boolean
  } | null
}

export const EMPTY_BILLING: BillingStatus = { available: { pro: false, pro_max: false }, subscription: null }

export async function fetchBillingStatus(): Promise<BillingStatus> {
  const res = await fetch('/api/billing/status', { cache: 'no-store' }).catch(() => null)
  if (!res || res.status >= 500) return { ...EMPTY_BILLING, unavailable: true }
  if (!res.ok) return EMPTY_BILLING
  return res.json().catch(() => ({ ...EMPTY_BILLING, unavailable: true }))
}
