import type { PoolClient } from 'pg'
import { freeCreditEmailHash } from '@/lib/usage'

// Introduktionserbjudandet har upphört: nya köp får aldrig rabatt (app/api/billing/checkout). Kvar finns bara
// hanteringen av köp som påbörjades medan erbjudandet gällde (webhook med Zoltras metadata introOffer = '1').
// Tabellen intro_offer_claims behålls med historiken; export och kontoradering hanteras i lib/account.ts.

/**
 * Markerar erbjudandet som utnyttjat (anropas i webhookens transaktion efter en rabatterad Checkout).
 * Idempotent: en redan satt tidpunkt ändras aldrig, så rabattperioden kan inte starta om.
 * Har adressen redan använt erbjudandet via ett annat konto sparas ärendet för manuell åtgärd.
 */
export async function redeemIntroOffer(client: PoolClient, userId: string, at: number, eventId: string): Promise<void> {
  const own = await client.query(
    'UPDATE intro_offer_claims SET redeemed_at = COALESCE(redeemed_at, to_timestamp($2)) WHERE user_id = $1', [userId, at]
  )
  if (own.rowCount) return
  const { rows } = await client.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [userId])
  if (!rows[0]) return
  const inserted = await client.query(
    `INSERT INTO intro_offer_claims (email_hash, user_id, reserved_at, redeemed_at) VALUES ($1, $2, to_timestamp($3), to_timestamp($3))
     ON CONFLICT (email_hash) DO NOTHING`,
    [freeCreditEmailHash(rows[0].email), userId, at]
  )
  if (inserted.rowCount) return
  console.error('[zoltra] Introduktionsrabatten användes av ett konto vars adress redan använt erbjudandet – kräver manuell åtgärd')
  await client.query(
    `INSERT INTO billing_reviews (stripe_event_id, type, user_id) VALUES ($1, 'intro_offer_conflict', $2)
     ON CONFLICT (stripe_event_id) DO NOTHING`,
    [eventId, userId]
  )
}
