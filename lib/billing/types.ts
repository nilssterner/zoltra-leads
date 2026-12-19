// Delade typer för abonnemangsstatus (klientsäkra – ingen Stripe-kod här).
export interface BillingStatus {
  available: { pro: boolean; pro_max: boolean }
  /** Introduktionserbjudandet: active = visas (konfigurerat), eligible = gäller för inloggat konto */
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
    /** När introduktionspriset upphör (kontot har utnyttjat erbjudandet), annars null */
    introEndsAt?: string | null
    /** Planbyte spärrat under pågående introduktionsrabatt (samma Stripe-bedömning som /api/billing/portal) */
    planChangeLocked?: boolean
  } | null
}

export const EMPTY_BILLING: BillingStatus = { available: { pro: false, pro_max: false }, subscription: null }

export async function fetchBillingStatus(): Promise<BillingStatus> {
  const res = await fetch('/api/billing/status', { cache: 'no-store' }).catch(() => null)
  return res?.ok ? res.json() : EMPTY_BILLING
}
