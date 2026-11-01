import { MAIL_INTEGRATIONS_ENABLED, mailIntegrationsDisabled } from '@/lib/features'
import { NextRequest, NextResponse } from 'next/server'
import { query, queryOne } from '@/lib/db'
import { ConnectedAccount, SequenceEnrollment, SequenceStep } from '@/lib/db/types'
import { sendMail } from '@/lib/mail/sender'
import { getUserPlan, reserveUsage, refundUsage } from '@/lib/usage'

// Får aldrig förrenderas vid bygget – ska köras vid varje anrop
export const dynamic = 'force-dynamic'

// TODO: sätt CRON_SECRET i .env.local och Vercel Environment Variables
function verifyCronSecret(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  // Utan hemlighet nekas alla anrop (fail closed)
  if (!secret) return false
  return req.headers.get('authorization') === `Bearer ${secret}`
}

/**
 * Vercel Cron-jobb – körs var 5:e minut.
 * Skickar väntande uppföljningsmail för aktiva enrollments.
 * Plan och utskickskvot läses från databasen (subscriptions/usage_counters).
 *
 * Driftsättning: konfigureras automatiskt via vercel.json.
 */
export async function GET(req: NextRequest) {
  if (!MAIL_INTEGRATIONS_ENABLED) return mailIntegrationsDisabled()
  if (!verifyCronSecret(req)) return NextResponse.json({ error: 'Ej auktoriserat' }, { status: 401 })

  type DueRow = SequenceEnrollment & {
    steps: SequenceStep[]
    sequence_name: string
  }

  const due = await query<DueRow>(
    `SELECT e.*,
            s.steps,
            s.name AS sequence_name
     FROM sequence_enrollments e
     JOIN sequences s ON s.id = e.sequence_id
     WHERE e.status = 'active' AND e.next_send_at <= NOW()
     LIMIT 50`,
    []
  ).catch(() => [] as DueRow[])

  let processed = 0
  let skippedQuota = 0
  let failed = 0

  for (const enrollment of due) {
    try {
      const steps: SequenceStep[] = Array.isArray(enrollment.steps) ? enrollment.steps : []
      const stepIndex = enrollment.current_step

      if (stepIndex >= steps.length) {
        await query(`UPDATE sequence_enrollments SET status='completed' WHERE id=$1`, [enrollment.id])
        continue
      }

      // ── Plan och kvot från databasen ────────────────────────────────────────
      const userPlan = await getUserPlan(enrollment.user_id)
      const { plan } = userPlan
      if (!plan.canSendEmail || !plan.canAutoFollowUp) {
        // Planen tillåter inte utskick – avbryt enrollment
        await query(`UPDATE sequence_enrollments SET status='cancelled' WHERE id=$1`, [enrollment.id])
        skippedQuota++
        continue
      }

      // ── Hämta kopplat mailkonto ─────────────────────────────────────────────
      const account = await queryOne<ConnectedAccount>(
        'SELECT * FROM connected_accounts WHERE user_id=$1 LIMIT 1',
        [enrollment.user_id]
      )
      if (!account) {
        console.warn(`[cron/followups] Inget kopplat mailkonto för user ${enrollment.user_id}`)
        continue
      }

      // Kvoten förbrukas atomärt före utskicket – slut på kvot: hoppa över tills nästa period
      const consumed = await reserveUsage(enrollment.user_id, 'send', userPlan)
      if (!consumed.ok) {
        console.warn(`[cron/followups] Kvot slut för user ${enrollment.user_id}`)
        skippedQuota++
        continue
      }

      const step = steps[stepIndex]
      const sendResult = await sendMail({
        account,
        to: enrollment.lead_email,
        subject: step.subject,
        body: step.body,
      }).catch(async err => {
        await refundUsage(consumed.reservation)
        throw err
      })

      await query(
        `INSERT INTO outbox (user_id, enrollment_id, lead_email, lead_name, subject, body, status, thread_id, message_id, sent_at)
         VALUES ($1,$2,$3,$4,$5,$6,'sent',$7,$8,NOW())`,
        [enrollment.user_id, enrollment.id, enrollment.lead_email, enrollment.lead_name, step.subject, step.body, sendResult.threadId, sendResult.messageId]
      )

      const nextStep = stepIndex + 1
      if (nextStep < steps.length) {
        const nextDelayMs = (steps[nextStep].delay_days ?? 1) * 24 * 60 * 60 * 1000
        await query(
          `UPDATE sequence_enrollments SET current_step=$2, next_send_at=$3 WHERE id=$1`,
          [enrollment.id, nextStep, new Date(Date.now() + nextDelayMs).toISOString()]
        )
      } else {
        await query(`UPDATE sequence_enrollments SET status='completed' WHERE id=$1`, [enrollment.id])
      }
      processed++
    } catch (err) {
      console.error(`[cron/followups] Fel för enrollment ${enrollment.id}:`, err)
      failed++
    }
  }

  return NextResponse.json({ processed, skippedQuota, failed, total: due.length })
}
