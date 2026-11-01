import { NextRequest } from 'next/server'
import { auth } from '@/lib/auth'

/**
 * Hämtar den inloggade användarens id från sessionen (Better Auth).
 * Returnerar null om ingen giltig session finns eller om e-postadressen inte är verifierad.
 */
export async function getUserId(req: NextRequest): Promise<string | null> {
  const session = await auth.api.getSession({ headers: req.headers }).catch(() => null)
  if (!session?.user.emailVerified) return null
  return session.user.id
}
