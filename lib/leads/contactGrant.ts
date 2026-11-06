import { createHmac, timingSafeEqual } from 'crypto'

// Behörighet för kontaktuppslag (/api/find-leads/contact): servern utfärdar en signerad behörighet efter en lyckad,
// betald SCB-sökning. Den är bunden till kontot, gäller bara arbetsställena i just den sökningen och löper ut efter
// 24 timmar. Den fungerar även när sökhistoriken är avstängd eller inte kunde sparas. Klienten kan inte lägga till
// företag, eftersom signaturen då inte stämmer. Nyckeln härleds från BETTER_AUTH_SECRET; utan nyckel utfärdas inget
// och inget godtas (fail-closed).

export const CONTACT_GRANT_TTL_MS = 24 * 60 * 60 * 1000
const MAX_TOKEN_LENGTH = 4096
const SCB_ID = /^scb:(\d{1,12})$/

interface Grant { v: 1; u: string; ids: number[]; exp: number }

function signingKey(): string | null {
  return process.env.BETTER_AUTH_SECRET || null
}

const sign = (key: string, payload: string) =>
  createHmac('sha256', key).update(`zoltra-contact-grant:v1.${payload}`).digest('base64url')

/** Behörighet för arbetsställena i en lyckad sökning. Null om nyckel saknas eller sökningen saknar SCB-leads. */
export function issueContactGrant(userId: string, leadIds: string[], now = Date.now()): string | null {
  const key = signingKey()
  const ids = leadIds.map(id => SCB_ID.exec(id)?.[1]).filter((id): id is string => Boolean(id)).map(Number)
  if (!key || !ids.length) return null
  const payload = Buffer.from(JSON.stringify({ v: 1, u: userId, ids, exp: now + CONTACT_GRANT_TTL_MS } satisfies Grant)).toString('base64url')
  return `${payload}.${sign(key, payload)}`
}

/** Sant bara om behörigheten är äkta, gäller kontot, inte har löpt ut och omfattar arbetsstället. */
export function contactGrantAllows(token: unknown, userId: string, cfarNr: number, now = Date.now()): boolean {
  const key = signingKey()
  if (!key || typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return false
  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra !== undefined) return false
  const expected = Buffer.from(sign(key, payload))
  const given = Buffer.from(signature)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false
  try {
    const grant = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Grant
    return grant.v === 1 && grant.u === userId && typeof grant.exp === 'number' && grant.exp > now
      && Array.isArray(grant.ids) && grant.ids.includes(cfarNr)
  } catch {
    return false
  }
}
