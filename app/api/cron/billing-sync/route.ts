import { NextRequest, NextResponse } from 'next/server'
import { getStripe, logStripeError } from '@/lib/billing/config'
import { syncStripeEvents } from '@/lib/billing/sync'
import { pruneLeadSearches } from '@/lib/leadSearches'
import { processReviewNotifications } from '@/lib/billing/reviewNotify'
import { opsLog, errorCategory } from '@/lib/log'
import { alertAdmin, alertCategory } from '@/lib/opsAlert'
import { purgeExpiredScbData } from '@/lib/leads/scbRetention'

// Daglig avstämning (Vercel Cron, vercel.json; reservkörning från GitHub Actions, .github/workflows/scb-retention-backup.yml).
// Svaret innehåller scbPurge (resultatet av SCB-rensningen, null om den misslyckades) så att reservkörningen kan larma.
// hämtar Stripe-händelser som webhooken missade – t.ex. en förnyelse
// för en användare som inte loggar in – och tillämpar dem med webhookens logik. Idempotent (stripe_events).
// Fönstret täcker flera dygn, så att en missad körning tas igen nästa dag.
// Varje körning loggar exakt en JSON-rad "zoltra":"cron_run" med job "billing-sync" och ok true/false: en dag utan
// sådan rad betyder en utebliven körning (larm i Vercel på frånvaro).
export const dynamic = 'force-dynamic'
export const maxDuration = 120
const WINDOW_S = 7 * 24 * 60 * 60

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  // Utan hemlighet nekas alla anrop (fail closed)
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Ej auktoriserat' }, { status: 401 })
  }
  // Sökhistorik äldre än 30 dagar raderas även för konton som inte söker igen
  const started = Date.now()
  let pruned = true
  // Misslyckade delsteg: aviseras till administratören efter körningen (påverkar inte svaret)
  const failures: { category: string; description: string }[] = []
  await pruneLeadSearches().catch(err => {
    pruned = false
    opsLog('error', 'cron_step', { job: 'billing-sync', step: 'prune_lead_searches', ...errorCategory(err) })
    failures.push({ category: `prune_lead_searches:${alertCategory(err)}`, description: 'Gallringen av sökhistorik äldre än 30 dagar misslyckades.' })
  })
  // SCB-uppgifter äldre än 28 dagar rensas (lib/leads/scbRetention.ts); körs även i scb-recheck, låset hindrar dubbelkörning
  let scbPurge: Awaited<ReturnType<typeof purgeExpiredScbData>> | null = null
  try {
    scbPurge = await purgeExpiredScbData()
  } catch (err) {
    opsLog('error', 'cron_step', { job: 'billing-sync', step: 'scb_retention', ...errorCategory(err) })
    failures.push({ category: `scb_retention:${alertCategory(err)}`, description: 'Rensningen av SCB-uppgifter äldre än 28 dagar misslyckades. Nästa körning försöker igen.' })
  }
  // Granskningsärenden: aviseringar som inte gick fram och påminnelser efter 2 arbetsdagar (ingen återbetalning)
  const notified = await processReviewNotifications().catch(err => {
    opsLog('error', 'cron_step', { job: 'billing-sync', step: 'review_notifications', ...errorCategory(err) })
    failures.push({ category: `review_notifications:${alertCategory(err)}`, description: 'Aviseringar och påminnelser för granskningsärenden kunde inte behandlas.' })
    return null
  })
  const alert = async () => { for (const f of failures) await alertAdmin('billing-sync', f.category, f.description) }
  const stripe = getStripe()
  if (!stripe) {
    opsLog(pruned && notified && scbPurge ? 'info' : 'error', 'cron_run', { job: 'billing-sync', ok: pruned && notified != null && scbPurge != null, stripe: 'not_configured', pruned, scbPurge: scbPurge ?? undefined, notified: notified ?? undefined, ms: Date.now() - started })
    await alert()
    return NextResponse.json({ synced: false, notified, scbPurge })
  }
  try {
    const result = await syncStripeEvents(stripe, Math.floor(Date.now() / 1000) - WINDOW_S)
    const ok = pruned && notified != null && scbPurge != null
    // retry_later: händelser som ännu inte kunde kopplas till ett konto (varning, inte fel i körningen)
    opsLog(!ok ? 'error' : result.retry_later ? 'warn' : 'info', 'cron_run', { job: 'billing-sync', ok, stripe: 'synced', pruned, scbPurge: scbPurge ?? undefined, ...result, notified: notified ?? undefined, ms: Date.now() - started })
    await alert()
    return NextResponse.json({ synced: true, ...result, notified, scbPurge })
  } catch (err) {
    logStripeError('Daglig Stripe-avstämning misslyckades', err)
    opsLog('error', 'cron_run', { job: 'billing-sync', ok: false, stripe: 'failed', pruned, ...errorCategory(err), ms: Date.now() - started })
    failures.push({ category: `stripe_sync:${alertCategory(err)}`, description: 'Den dagliga avstämningen mot Stripe misslyckades. Missade händelser tas igen vid nästa körning (7 dygns fönster).' })
    await alert()
    return NextResponse.json({ synced: false, scbPurge }, { status: 503 })
  }
}
