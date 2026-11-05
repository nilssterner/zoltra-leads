// Tillfälliga fel vid kontaktuppslag (429/503): högst ETT nytt försök, och bara om väntetiden är kort.
// Längre Retry-After (t.ex. när SCB spärrat nyckeln en stund) ger inget nytt försök, så att inga anropsstormar uppstår.

export const MAX_RETRY_WAIT_SEC = 20
const DEFAULT_WAIT_SEC = 3

/** Väntetid före det enda nya försöket i millisekunder, eller null när inget nytt försök ska göras. */
export function contactRetryDelayMs(status: number, retryAfter: string | null, attempt: number): number | null {
  if (attempt > 0 || (status !== 429 && status !== 503)) return null
  const header = retryAfter?.trim() ?? ''
  const sec = /^\d+$/.test(header) ? Number(header) : DEFAULT_WAIT_SEC
  return sec <= MAX_RETRY_WAIT_SEC ? Math.max(sec, 1) * 1000 : null
}
