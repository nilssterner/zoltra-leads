import { MAIL_INTEGRATIONS_ENABLED, mailIntegrationsDisabled } from '@/lib/features'
import { NextRequest, NextResponse } from 'next/server'
import { outlookAuthUrl, MICROSOFT_CLIENT_ID, BASE_URL, newOAuthState, setOAuthState } from '@/lib/mail/oauth'
import { getUserId } from '@/lib/db/session'

export async function GET(req: NextRequest) {
  if (!MAIL_INTEGRATIONS_ENABLED) return mailIntegrationsDisabled()
  if (!MICROSOFT_CLIENT_ID) {
    return NextResponse.json(
      { error: 'Outlook OAuth är inte konfigurerat. Lägg till MICROSOFT_CLIENT_ID i .env.local' },
      { status: 501 }
    )
  }

  // Endast inloggade användare kan koppla ett mailkonto
  if (!await getUserId(req)) {
    return NextResponse.redirect(`${BASE_URL}/?error=outlook_auth_misslyckades`)
  }

  // state = slumpmässigt engångsvärde (CSRF-skydd), bundet till webbläsaren via cookie
  const state = newOAuthState()
  const res = NextResponse.redirect(outlookAuthUrl(state))
  setOAuthState(res, 'outlook', state)
  return res
}
