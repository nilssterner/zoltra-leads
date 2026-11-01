import type { PoolClient } from 'pg'

// Äldre rader från tiden med anonyma sessioner: user_id finns inte i users.
// Raderna kan inte tillhöra något riktigt konto (nya rader kräver ett befintligt konto via
// främmande nyckel). Barnrader först, så att inga beroenden bryts.
export const ORPHAN_TABLES = ['sequence_enrollments', 'outbox', 'sequences', 'lead_contacts', 'connected_accounts'] as const

const ORPHAN_WHERE = 'user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = t.user_id)'

export async function countOrphans(client: PoolClient): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of ORPHAN_TABLES) {
    const { rows } = await client.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${table} t WHERE ${ORPHAN_WHERE}`)
    counts[table] = rows[0].n
  }
  return counts
}

/**
 * Raderar rader utan konto i en transaktion och validerar sedan de främmande nycklarna
 * (som lades till som NOT VALID). Rader som tillhör befintliga konton rörs aldrig.
 * Kör alltid countOrphans (torrkörning) och ta en säkerhetskopia först.
 */
export async function deleteOrphans(client: PoolClient): Promise<Record<string, number>> {
  const deleted: Record<string, number> = {}
  await client.query('BEGIN')
  try {
    for (const table of ORPHAN_TABLES) {
      const { rowCount } = await client.query(`DELETE FROM ${table} t WHERE ${ORPHAN_WHERE}`)
      deleted[table] = rowCount ?? 0
    }
    for (const table of ORPHAN_TABLES) {
      await client.query(`ALTER TABLE ${table} VALIDATE CONSTRAINT ${table}_user_id_fkey`)
    }
    await client.query('COMMIT')
    return deleted
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null)
    throw err
  }
}
