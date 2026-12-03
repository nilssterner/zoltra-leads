// Behörighet för administration av granskningsärenden: miljöns egen lista ZOLTRA_ADMIN_USER_IDS (samma som spärrlistan).
export function isBillingAdmin(userId: string | null | undefined): boolean {
  if (!userId) return false
  return (process.env.ZOLTRA_ADMIN_USER_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean).includes(userId)
}
