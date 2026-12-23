import { sendAuthEmail } from '@/lib/mail/authEmail'
import { ADMIN_EMAIL } from '@/lib/billing/reviewNotify'
import { opsLog, errorCategory, scrubMessage } from '@/lib/log'

// Driftavisering till administratören via Resend (samma utskick som systemmejlen, lib/mail/authEmail.ts) när en
// cron-körning eller webhooken misslyckas – fungerar även utan larm i Vercel. Regler:
// - Bara jobb, tidpunkt (UTC), miljö, felkategori och en kort fast beskrivning. Aldrig personuppgifter, tokens,
//   nycklar, anslutningssträngar eller felmeddelanden i klartext (bara klassnamn och felkod, och beskrivningen rensas).
// - Högst ett mejl per jobb, kategori och dygn (UTC), även mellan serverinstanser och efter omstarter: nyckeln
//   innehåller datumet och skickas som Resends idempotensnyckel (Resend lagrar den i 24 timmar och skickar inte
//   igen). Svarar Resend 409 (nyckeln redan använd, t.ex. med annan tidpunkt i texten) räknas det som dubblett.
//   Samma instans skickar dessutom inte igen (sparar ett anrop).
// - Bara Vercel Production skickar mejl. Preview och lokalt loggas aviseringen i stället ("skipped"), så att
//   testhändelser i Preview aldrig ger mejl.
// - Kastar aldrig: ett misslyckat utskick loggas ("zoltra":"ops_alert") och påverkar inte jobbets resultat.
// - Lokalt (`next dev`) skickas inga riktiga mejl (lib/mail/authEmail.ts).

const SAFE = /^[A-Za-z0-9_.:-]{1,64}$/
const sentThisInstance = new Set<string>()

export type AlertResult = 'sent' | 'duplicate' | 'skipped' | 'failed'

export const environmentLabel = () => (process.env.VERCEL ? (process.env.VERCEL_ENV === 'production' ? 'Production'
  : process.env.VERCEL_ENV === 'preview' ? 'Preview' : process.env.VERCEL_ENV ?? 'okänd') : 'lokal')

/** Felkategori från ett fel: klassnamn och eventuell felkod, aldrig meddelandet */
export function alertCategory(err: unknown): string {
  const { errorName, errorCode } = errorCategory(err)
  return errorCode ? `${errorName}:${errorCode}` : errorName
}

export async function alertAdmin(job: string, category: string, description: string, nowMs = Date.now()): Promise<AlertResult> {
  const safeJob = SAFE.test(job) ? job : 'okänt-jobb'
  const safeCategory = SAFE.test(category) ? category : 'okänd'
  const env = environmentLabel()
  const at = new Date(nowMs).toISOString()
  const day = at.slice(0, 10)
  const key = `zoltra-ops-${env}-${safeJob}-${safeCategory}-${day}`.replace(/[^A-Za-z0-9_.:-]/g, '-')
  if (sentThisInstance.has(key)) return 'duplicate'
  if (process.env.VERCEL_ENV !== 'production' || !process.env.VERCEL) {
    opsLog('info', 'ops_alert', { job: safeJob, category: safeCategory, environment: env, outcome: 'skipped' })
    return 'skipped'
  }
  try {
    await sendAuthEmail({
      to: ADMIN_EMAIL,
      subject: `Zoltra (${env}): ${safeJob} misslyckades`,
      text: [
        `Jobb: ${safeJob}`,
        `Tidpunkt (UTC): ${at}`,
        `Miljö: ${env}`,
        `Felkategori: ${safeCategory}`,
        `Beskrivning: ${scrubMessage(description)}`,
        '',
        'Se Vercels loggar (sök på "zoltra" och jobbets namn) för detaljer. Högst ett mejl per jobb och felkategori och dygn.',
      ].join('\n'),
    }, key)
    sentThisInstance.add(key)
    return 'sent'
  } catch (err) {
    if ((err as { status?: unknown })?.status === 409) {
      sentThisInstance.add(key)
      return 'duplicate'
    }
    opsLog('error', 'ops_alert', { job: safeJob, category: safeCategory, outcome: 'failed', ...errorCategory(err) })
    return 'failed'
  }
}

/** Endast för tester: glömmer vilka aviseringar som skickats i denna instans */
export function resetOpsAlertsForTests(): void {
  sentThisInstance.clear()
}
