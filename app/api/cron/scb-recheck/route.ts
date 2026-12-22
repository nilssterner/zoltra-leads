import { NextRequest, NextResponse } from 'next/server'
import { recheckScbWorkplaces } from '@/lib/leads/scbRecheck'
import { PRODUCTION_ENABLED, SCB_RECHECK_IN_PRODUCTION } from '@/lib/leads/suppressionTargets'
import { opsLog, errorCategory } from '@/lib/log'

// Daglig omkontroll av SCB:s spärrar för sparade SCB-leads (Vercel Cron, vercel.json; lib/leads/scbRecheck.ts).
// Kräver CRON_SECRET (utan hemlighet nekas alla anrop). Spärrad i Production tills lib/launch-gate.json aktiverar
// både lanseringen och omkontrollen. Vercel kör cron bara mot Production; i Preview körs den manuellt med hemligheten.
export const dynamic = 'force-dynamic'
// Under Vercels gräns på 300 s (Hobby); omkontrollen stannar efter 240 s
export const maxDuration = 300

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Ej auktoriserat' }, { status: 401 })
  }
  // Production: bara när både lanseringen och omkontrollen är aktiverade (lib/launch-gate.json)
  if (process.env.VERCEL_ENV === 'production' && !(PRODUCTION_ENABLED && SCB_RECHECK_IN_PRODUCTION)) {
    return NextResponse.json({ error: 'Inte aktiverad' }, { status: 404 })
  }
  const started = Date.now()
  try {
    const result = await recheckScbWorkplaces()
    const ok = !result.busy && result.failed === 0 && result.staleOver10Days === 0
    opsLog(ok ? 'info' : 'error', 'cron_run', { job: 'scb-recheck', ok, checked: result.checked, failed: result.failed,
      staleOver10Days: result.staleOver10Days, busy: Boolean(result.busy), stoppedEarly: Boolean(result.stoppedEarly), ms: Date.now() - started })
    const line = `[zoltra] SCB-omkontroll: kontrollerade=${result.checked} misslyckade=${result.failed} äldre_än_10_dagar=${result.staleOver10Days}`
      + (result.busy ? ' (en annan körning pågår)' : result.stoppedEarly ? ' (avbruten: tidsbudget eller 429)' : '')
    if (result.staleOver10Days > 0 || result.failed > 0) console.error(line); else console.log(line)
    return NextResponse.json(result, { status: result.busy ? 409 : 200 })
  } catch (err) {
    console.error(`[zoltra] SCB-omkontroll misslyckades: ${(err as Error)?.constructor?.name ?? 'Error'}`)
    opsLog('error', 'cron_run', { job: 'scb-recheck', ok: false, ...errorCategory(err), ms: Date.now() - started })
    return NextResponse.json({ error: 'Omkontrollen kunde inte köras' }, { status: 503 })
  }
}
