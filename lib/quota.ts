import { PLANS, PlanId, DEFAULT_PLAN_ID } from './plans'

// Kredit- och sökgränsvisning i klienten. Värdena kommer alltid från servern (/api/quota och svaren från
// find-leads/generate-email) – klienten kan inte påverka plan, krediter eller förbrukning.
// Serverlogiken finns i lib/usage.ts.

export interface UserQuota {
  planId: PlanId
  creditsUsed: number
  /** Krediter i perioden (0 om Free-krediterna redan har använts av ett annat konto) */
  creditsLimit: number
  leadSearchesUsed: number
  leadSearchesLimit: number
}

export const DEFAULT_QUOTA: UserQuota = {
  planId: DEFAULT_PLAN_ID,
  creditsUsed: 0,
  creditsLimit: PLANS[DEFAULT_PLAN_ID].limits.credits,
  leadSearchesUsed: 0,
  leadSearchesLimit: PLANS[DEFAULT_PLAN_ID].limits.leadSearches,
}

export function creditsLeft(quota: UserQuota): number {
  return Math.max(0, quota.creditsLimit - quota.creditsUsed)
}

export function leadSearchesLeft(quota: UserQuota): number {
  return Math.max(0, quota.leadSearchesLimit - quota.leadSearchesUsed)
}
