import { MAIL_INTEGRATIONS_ENABLED, mailIntegrationsDisabled } from '@/lib/features'
import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne, query } from '@/lib/db'
import { ConnectedAccount } from '@/lib/db/types'
import { sendMail } from '@/lib/mail/sender'
import { getUserPlan, reserveUsage, refundUsage, serviceUnavailable, UserPlan, QuotaResult } from '@/lib/usage'
import { logServerError } from '@/lib/log'

export async function POST(req: NextRequest) {
  if (!MAIL_INTEGRATIONS_ENABLED) return mailIntegrationsDisabled()
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session hittades' }, { status: 401 })

  let userPlan: UserPlan
  try {
    userPlan = await getUserPlan(userId)
  } catch (err) {
    logServerError('/api/send', err)
    return serviceUnavailable()
  }
  const { plan } = userPlan

  // ── Plancheck: planer utan utskick får inte skicka mail ───────────────────────────
  if (!plan.canSendEmail) {
    return NextResponse.json(
      { error: `Utskick via kopplat mailkonto ingår inte i ${plan.name}-planen.` },
      { status: 402 }
    )
  }

  // ── Kopplat mailkonto ─────────────────────────────────────────────────────
  const account = await queryOne<ConnectedAccount>(
    'SELECT * FROM connected_accounts WHERE user_id=$1 LIMIT 1',
    [userId]
  )
  if (!account) {
    return NextResponse.json(
      { error: 'Inget mailkonto kopplat. Koppla ditt Gmail- eller Outlook-konto under Utskick-fliken.' },
      { status: 400 }
    )
  }

  const body = await req.json() as {
    to: string; leadName: string; subject: string; body: string
    enrollmentId?: string; inReplyToMessageId?: string; inReplyToThreadId?: string
  }
  if (!body.to || !body.subject || !body.body) {
    return NextResponse.json({ error: 'Mottagare, ämne och innehåll är obligatoriska' }, { status: 400 })
  }

  // ── Utskickskvot: förbrukas atomärt före utskicket, återförs om det misslyckas ──
  let consumed: QuotaResult
  try {
    consumed = await reserveUsage(userId, 'send', userPlan)
  } catch (err) {
    logServerError('/api/send', err)
    return serviceUnavailable()
  }
  if (!consumed.ok) return NextResponse.json({ error: consumed.error }, { status: 402 })

  let result: Awaited<ReturnType<typeof sendMail>>
  try {
    result = await sendMail({
      account,
      to: body.to,
      subject: body.subject,
      body: body.body,
      inReplyToMessageId: body.inReplyToMessageId,
      inReplyToThreadId: body.inReplyToThreadId,
    })
  } catch (err) {
    await refundUsage(consumed.reservation)
    const msg = err instanceof Error ? err.message : 'Okänt fel'
    await query(
      `INSERT INTO outbox (user_id, lead_email, lead_name, subject, body, status) VALUES ($1,$2,$3,$4,$5,'failed')`,
      [userId, body.to, body.leadName ?? '', body.subject, body.body]
    ).catch(() => null)
    return NextResponse.json({ error: `Utskick misslyckades: ${msg}` }, { status: 500 })
  }

  // Mailet är skickat – ett loggfel får inte återföra kvoten eller rapporteras som misslyckat utskick
  await query(
    `INSERT INTO outbox (user_id, enrollment_id, lead_email, lead_name, subject, body, status, thread_id, message_id, sent_at)
     VALUES ($1,$2,$3,$4,$5,$6,'sent',$7,$8,NOW())`,
    [userId, body.enrollmentId ?? null, body.to, body.leadName ?? '', body.subject, body.body, result.threadId, result.messageId]
  ).catch(err => console.error('Kunde inte logga utskick:', err))

  return NextResponse.json({ ok: true, ...result, quota: consumed.quota })
}
