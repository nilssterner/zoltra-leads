import { AsyncLocalStorage } from 'async_hooks'
import { pool } from '@/lib/db'
import { isLiveTestMode, isMockMode } from '@/lib/mockMode'

// Kostnadsloggning för externa anrop – endast server. Loggen innehåller aldrig nycklar, sökord,
// företagsnamn, e-post eller användar-id; kostnad per konto summeras separat i user_api_costs.
//
// Listpriser i USD (första prisbandet, utan gratiskvoter, rabatter eller moms), kontrollerade 28 oktober 2026:
// - Google: https://developers.google.com/maps/billing-and-pricing/pricing
//   Text Search Enterprise 35 USD/1 000 (1 000 gratis/mån) – fältmasken med telefon, webbplats och betyg
//   ger Enterprise-SKU:n. Geocoding 5 USD/1 000 (10 000 gratis/mån).
// - Anthropic: claude-sonnet-4-6 3 USD/1 M input-token, 15 USD/1 M output-token.
// - SCB:s företagsregister och hämtning av företags webbplatser: ingen avgift (räknas som anrop).
// Ändra priser bara här.
export const PRICES_USD = {
  'google:geocoding': { perCall: 5 / 1000 },
  'google:places-text-search': { perCall: 35 / 1000 },
  'anthropic:claude-sonnet-4-6': { input: 3 / 1_000_000, output: 15 / 1_000_000 },
  'scb:api': { perCall: 0 },
  'web:email-lookup': { perCall: 0 },
} as const

export type CostItem = keyof typeof PRICES_USD
export type CostMode = 'mock' | 'test' | 'live_test' | 'production'
export type CostOperation = 'leadSearch' | 'emailGeneration'

export interface CostEntry {
  item: CostItem
  calls?: number
  inputTokens?: number
  outputTokens?: number
  failed?: boolean
}

/** Var kommer anropet ifrån? Testdata (mock) kostar aldrig något. */
export function costMode(): CostMode {
  if (isMockMode()) return 'mock'
  if (process.env.NODE_ENV === 'test') return 'test'
  return isLiveTestMode() ? 'live_test' : 'production'
}

export function estimateUsd({ item, calls = 1, inputTokens = 0, outputTokens = 0 }: CostEntry, mode: CostMode = 'production'): number {
  if (mode === 'mock') return 0
  const price = PRICES_USD[item]
  const usd = 'perCall' in price ? price.perCall * calls : price.input * inputTokens + price.output * outputTokens
  return Math.round(usd * 1e6) / 1e6 // samma precision som databasen
}

/** Räknar anrop i en adapter (t.ex. SCB) inom en och samma förfrågan. */
export const callCounter = new AsyncLocalStorage<{ calls: number }>()

/**
 * Loggar externa anrop för EN leadsökning eller mejlgenerering (samma requestId) och lägger till
 * kostnaden på kontots månad. Får aldrig stoppa en förfrågan: fel loggas bara.
 */
export async function logApiCosts(
  operation: CostOperation, entries: CostEntry[], context: { requestId: string; userId?: string; mode?: CostMode }
): Promise<void> {
  if (!pool || !entries.length) return
  const mode = context.mode ?? costMode()
  let calls = 0, input = 0, output = 0, usd = 0
  try {
    for (const entry of entries) {
      const cost = estimateUsd(entry, mode)
      calls += entry.calls ?? 1
      input += entry.inputTokens ?? 0
      output += entry.outputTokens ?? 0
      usd += cost
      if (mode === 'live_test') {
        console.info(`[zoltra-kostnad] ${operation} ${entry.item} anrop=${entry.calls ?? 1} in=${entry.inputTokens ?? '-'} ut=${entry.outputTokens ?? '-'} ≈ $${cost.toFixed(4)}`)
      }
      await pool.query(
        `INSERT INTO api_cost_log (operation, item, calls, input_tokens, output_tokens, estimated_usd, live_test, mode, request_id, failed)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [operation, entry.item, entry.calls ?? 1, entry.inputTokens ?? null, entry.outputTokens ?? null, cost,
          mode === 'live_test', mode, context.requestId, entry.failed === true]
      )
    }
    if (context.userId) {
      await pool.query(
        `INSERT INTO user_api_costs (user_id, month, operation, mode, requests, external_calls, input_tokens, output_tokens, estimated_usd)
         VALUES ($1, date_trunc('month', NOW() AT TIME ZONE 'Europe/Stockholm')::date, $2, $3, 1, $4, $5, $6, $7)
         ON CONFLICT (user_id, month, operation, mode) DO UPDATE SET
           requests = user_api_costs.requests + 1,
           external_calls = user_api_costs.external_calls + EXCLUDED.external_calls,
           input_tokens = user_api_costs.input_tokens + EXCLUDED.input_tokens,
           output_tokens = user_api_costs.output_tokens + EXCLUDED.output_tokens,
           estimated_usd = user_api_costs.estimated_usd + EXCLUDED.estimated_usd`,
        [context.userId, operation, mode, calls, input, output, usd]
      )
    }
  } catch (err) {
    console.error('[zoltra] Kunde inte logga API-kostnad:', (err as Error)?.message)
  }
}
