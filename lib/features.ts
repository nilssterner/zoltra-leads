import { NextResponse } from 'next/server'

// Gmail/Outlook (OAuth, utskick, uppföljningar och svarskontroll) ingår inte i första lanseringen.
// Avsiktligt hårdkodat (inte en miljövariabel): ska inte aktiveras förrän OAuth-tokens krypteras.
// Befintliga rader i connected_accounts m.fl. lämnas orörda; användaren kan fortfarande koppla bort kontot.
export { MAIL_INTEGRATIONS_ENABLED } from '@/lib/featureFlags'

export function mailIntegrationsDisabled(): NextResponse {
  return NextResponse.json({ error: 'Funktionen är inte tillgänglig.' }, { status: 404 })
}
