import { randomUUID } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { pool } from '@/lib/db'
import { verifyCurrentPassword } from '@/lib/account'
import { clientIp, enforceRateLimit } from '@/lib/rateLimit'
import { auditStore } from '@/lib/leads/suppressionAnchor'
import { normalizeSuppressionEmail, normalizeSuppressionPhone, suppressionKeyId } from '@/lib/leads/suppression'
import {
  addSuppression, reconcileSuppressions, verifySuppressions, withdrawSuppression,
  REQUEST_REF, VERIFICATION_METHODS, type VerificationMethod,
} from '@/lib/maintenance/suppression'

// Administration av spärrlistan (GDPR etapp 2, docs/gdpr-invandningar.md). Återanvänder add, withdraw, verify och
// reconcile i lib/maintenance/suppression.ts mot miljöns egen databas, eget ankarlager och egen nyckel.
//
// - Avstängd (404) om ZOLTRA_SUPPRESSION_ADMIN inte är "1" i miljön.
// - Bara inloggade användare i ZOLTRA_ADMIN_USER_IDS (miljöns egen lista), och lösenordet anges vid varje anrop.
// - Bara från Zoltras egen sida: Origin krävs och måste vara Zoltras (utöver middleware.ts), och JSON krävs.
// - Ärendereferens krävs för add, withdraw och reconcile --execute. withdraw och reconcile --execute kräver dessutom
//   att åtgärden och ärendereferensen skrivs in igen som bekräftelse. Utan execute: torrkörning.
// - Auditlogg i två lager, båda skrivna före åtgärden: miljöns privata Blob-lager (append-only, överlever en
//   återställning av databasen) och suppression_audit. Kan någon av dem inte skrivas utförs inget. Värdet, hashen och nyckeln
//   lämnas aldrig ut eller loggas – svaret innehåller bara antal och orsakskoder.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LIMIT = 20
const WINDOW_MS = 15 * 60 * 1000
const ACTIONS = ['add', 'withdraw', 'verify', 'reconcile'] as const
type Action = typeof ACTIONS[number]

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

/** Miljöns namn: på Vercel preview eller production, annars local. */
const environment = () => (process.env.VERCEL ? process.env.VERCEL_ENV ?? 'unknown' : 'local')

const adminIds = () => (process.env.ZOLTRA_ADMIN_USER_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean)

function isAdmin(userId: string): boolean {
  return adminIds().includes(userId)
}

/**
 * Tillfällig diagnostik för nekad behörighet – bara i Preview av stripe-preview, aldrig Production. Bara sant/falskt:
 * aldrig ID, listans innehåll eller längd. Ges först efter giltig inloggning och ger ingen behörighet.
 */
function adminDiagnostics(userId: string) {
  if (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== 'stripe-preview') return undefined
  const ids = adminIds()
  const loose = (id: string) => id.replace(/^["']+|["']+$/g, '').trim().toLowerCase()
  return {
    adminListConfigured: ids.length > 0,
    sessionUserInList: ids.includes(userId),
    // Matchar om citattecken och skiftläge ignoreras: tyder på formatfel i miljövariabeln
    looseMatch: ids.some(id => loose(id) === userId.toLowerCase()),
    previewStripePreview: true,
  }
}

/** Origin krävs och måste vara Zoltras egen (BETTER_AUTH_URL eller förfrågans värd). */
function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get('origin')
  if (!origin || req.headers.get('sec-fetch-site') === 'cross-site') return false
  const hosts = new Set([req.headers.get('host'), req.nextUrl.host])
  try { if (process.env.BETTER_AUTH_URL) hosts.add(new URL(process.env.BETTER_AUTH_URL).host) } catch { /* ignoreras */ }
  try { return hosts.has(new URL(origin).host) } catch { return false }
}

interface Body {
  action?: unknown; password?: unknown; requestRef?: unknown; kind?: unknown; value?: unknown
  verifiedBy?: unknown; execute?: unknown; applyWithdrawals?: unknown; confirm?: unknown
}

export async function POST(req: NextRequest) {
  if (process.env.ZOLTRA_SUPPRESSION_ADMIN !== '1' || !pool) return json({ error: 'Hittades inte.' }, 404)
  if (!sameOrigin(req) || !req.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return json({ error: 'Otillåtet ursprung.' }, 403)
  }
  const userId = await getUserId(req)
  if (!userId) return json({ error: 'Logga in.' }, 401)
  if (!isAdmin(userId)) {
    const diagnostics = adminDiagnostics(userId)
    return json({ error: 'Saknar behörighet.', ...(diagnostics && { diagnostics }) }, 403)
  }
  const limited = await enforceRateLimit([`suppression-admin:${userId}`, `suppression-admin-ip:${clientIp(req)}`], LIMIT, WINDOW_MS)
  if (limited) return limited

  const body = await req.json().catch(() => null) as Body | null
  if (!body || typeof body !== 'object') return json({ error: 'Ogiltig förfrågan.' }, 400)
  if (!await verifyCurrentPassword(req, body.password)) return json({ error: 'Fel lösenord.' }, 403)

  const action = body.action as Action
  if (!ACTIONS.includes(action)) return json({ error: `Ange action: ${ACTIONS.join(', ')}.` }, 400)
  const execute = body.execute === true
  const requestRef = typeof body.requestRef === 'string' ? body.requestRef : null
  const needsRef = action === 'add' || action === 'withdraw' || (action === 'reconcile' && execute)
  if (needsRef && !(requestRef && REQUEST_REF.test(requestRef))) return json({ error: 'Ange requestRef på formen INV-ÅÅÅÅ-NNN.' }, 400)
  if (requestRef !== null && !REQUEST_REF.test(requestRef)) return json({ error: 'Ogiltig requestRef.' }, 400)
  // Återkallelse och reconcile --execute ändrar spärrlistan på ett sätt som är svårt att ångra: kräver bekräftelse
  if (execute && (action === 'withdraw' || action === 'reconcile') && body.confirm !== `${action}:${requestRef}`) {
    return json({ error: `Bekräfta med confirm: "${action}:<requestRef>".` }, 400)
  }
  if (body.applyWithdrawals === true && !(action === 'reconcile' && execute)) return json({ error: 'applyWithdrawals kräver reconcile med execute.' }, 400)
  const kind = body.kind
  if (action === 'add' || action === 'withdraw') {
    if (kind !== 'email' && kind !== 'phone') return json({ error: 'Ange kind: email eller phone.' }, 400)
    const valid = typeof body.value === 'string' && body.value.length <= 320
      && (kind === 'email' ? normalizeSuppressionEmail(body.value) : normalizeSuppressionPhone(body.value))
    if (!valid) return json({ error: kind === 'email' ? 'E-postadressen kunde inte tolkas.' : 'Telefonnumret kunde inte tolkas.' }, 400)
  }
  if (action === 'add' && !VERIFICATION_METHODS.includes(body.verifiedBy as VerificationMethod)) {
    return json({ error: `Ange verifiedBy: ${VERIFICATION_METHODS.join(', ')}.` }, 400)
  }

  // Auditloggen skrivs först, i Blob och i databasen: utan båda utförs ingenting (fail closed)
  const external = auditStore()
  if (!external) return json({ error: 'Auditlagret saknas – inget har ändrats.' }, 503)
  const auditId = randomUUID()
  const startedAt = new Date().toISOString()
  const record = { auditId, adminUserId: userId, action, execute, requestRef, environment: environment() }
  const name = (phase: string) => `${startedAt.replace(/[:.]/g, '-')}-${auditId}-${phase}.json`
  const started = await external.append(name('start'), { ...record, phase: 'start', at: startedAt }).then(() => true, () => false)
  if (!started) return json({ error: 'Auditloggen kunde inte skrivas – inget har ändrats.' }, 503)
  const inserted = await pool.query(
    `INSERT INTO suppression_audit (audit_id, admin_user_id, action, execute, request_ref, environment) VALUES ($1, $2, $3, $4, $5, $6)`,
    [auditId, userId, action, execute, requestRef, environment()],
  ).then(() => true, () => false)
  if (!inserted) {
    await external.append(name('result'), { ...record, phase: 'result', at: new Date().toISOString(), result: 'aborted:audit_db' }).catch(() => null)
    return json({ error: 'Auditloggen kunde inte skrivas – inget har ändrats.' }, 503)
  }
  /** Resultatet i båda lagren. Returnerar false om något lager inte kunde uppdateras (åtgärden är då redan utförd). */
  const finish = async (result: string) => {
    const [db, blob] = await Promise.all([
      pool!.query('UPDATE suppression_audit SET result = $1, finished_at = now() WHERE audit_id = $2', [result, auditId]).then(() => true, () => false),
      external.append(name('result'), { ...record, phase: 'result', at: new Date().toISOString(), result }).then(() => true, () => false),
    ])
    if (!db || !blob) console.error(`[zoltra] Spärrlistan: resultatet kunde inte loggas fullständigt (audit ${auditId})`)
    return db && blob
  }

  const client = await pool.connect().catch(() => null)
  if (!client) { await finish('error:db_unavailable'); return json({ error: 'Databasen kunde inte nås – inget har ändrats.' }, 503) }
  try {
    const value = body.value as string
    let result: unknown
    if (action === 'add') {
      result = await addSuppression(client, { kind: kind as 'email' | 'phone', value, requestRef: requestRef!, verifiedBy: body.verifiedBy as VerificationMethod }, { execute })
    } else if (action === 'withdraw') {
      result = await withdrawSuppression(client, { kind: kind as 'email' | 'phone', value, requestRef: requestRef! }, { execute })
    } else if (action === 'verify') {
      result = await verifySuppressions(client)
    } else {
      result = await reconcileSuppressions(client, { execute, applyWithdrawals: body.applyWithdrawals === true })
    }
    const auditComplete = await finish(execute ? 'ok' : 'ok:dry_run')
    console.log(`[zoltra] Spärrlistan: ${action}${execute ? '' : ' (torrkörning)'} av administratör (audit ${auditId}) – ok`)
    return json({ ok: true, action, execute, environment: environment(), keyId: suppressionKeyId().slice(0, 8), auditId, auditComplete, result })
  } catch (err) {
    const code = `error:${(err as Error)?.constructor?.name ?? 'Error'}`
    await finish(code)
    console.error(`[zoltra] Spärrlistan: ${action} misslyckades (audit ${auditId}): ${code}`)
    return json({ error: 'Åtgärden kunde inte genomföras. Kontrollera läget med verify.', code, auditId }, 503)
  } finally {
    client.release()
  }
}
