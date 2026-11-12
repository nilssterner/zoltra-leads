import type { PoolClient } from 'pg'
import { queryOne } from '@/lib/db'
import { freeCreditEmailHash } from '@/lib/usage'
import { introOfferEndsAt } from '@/lib/pricing'

// Spärr för introduktionserbjudandet (tabellen intro_offer_claims, en rad per normaliserad e-postadress).
// - Behörig: kontot har aldrig haft en betald period och adressen har inte använt eller reserverat erbjudandet
//   via ett annat konto.
// - Reservation när en rabatterad Checkout skapas: ett annat konto med samma adress kan då inte få rabatten samtidigt.
// - Utnyttjad när en verifierad webhook bekräftar köpet (idempotent; tidpunkten är händelsens, inte leveransens).
// - Kontoradering: utnyttjade rader sparas utan koppling till kontot, reservationer tas bort (lib/account.ts).

interface ClaimRow { user_id: string; redeemed_at: Date | null }

async function hasPaidBefore(userId: string): Promise<boolean> {
  const row = await queryOne(
    'SELECT 1 FROM subscriptions WHERE user_id = $1 AND (paid_plan_id IS NOT NULL OR paid_through IS NOT NULL)', [userId]
  )
  return row != null
}

const available = (row: ClaimRow | null, userId: string) => !row || (row.user_id === userId && row.redeemed_at == null)

/** Kan kontot få introduktionspriset? Läser bara (för visning). */
export async function introOfferEligible(userId: string, email: string): Promise<boolean> {
  if (await hasPaidBefore(userId)) return false
  const row = await queryOne<ClaimRow>('SELECT user_id, redeemed_at FROM intro_offer_claims WHERE email_hash = $1', [freeCreditEmailHash(email)])
  return available(row, userId)
}

/** Reserverar erbjudandet för kontot innan en rabatterad Checkout skapas. True om kontot får rabatten. */
export async function reserveIntroOffer(userId: string, email: string): Promise<boolean> {
  if (await hasPaidBefore(userId)) return false
  const row = await queryOne<ClaimRow>(
    `WITH reserved AS (
       INSERT INTO intro_offer_claims (email_hash, user_id) VALUES ($1, $2)
       ON CONFLICT (email_hash) DO NOTHING RETURNING user_id, redeemed_at
     )
     SELECT user_id, redeemed_at FROM reserved
     UNION ALL SELECT user_id, redeemed_at FROM intro_offer_claims WHERE email_hash = $1
     LIMIT 1`,
    [freeCreditEmailHash(email), userId]
  )
  return available(row, userId)
}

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

/** När introduktionspriset upphör för kontot, eller null om kontot inte har utnyttjat erbjudandet. */
export async function introOfferEndForUser(userId: string): Promise<Date | null> {
  const row = await queryOne<{ redeemed_at: Date }>(
    'SELECT redeemed_at FROM intro_offer_claims WHERE user_id = $1 AND redeemed_at IS NOT NULL ORDER BY redeemed_at LIMIT 1', [userId]
  )
  return row ? introOfferEndsAt(new Date(row.redeemed_at)) : null
}
