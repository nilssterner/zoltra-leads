import { MAIL_INTEGRATIONS_ENABLED, mailIntegrationsDisabled } from '@/lib/features'
import { NextRequest, NextResponse } from 'next/server'
import { gmailAuthUrl, GOOGLE_CLIENT_ID, BASE_URL, newOAuthState, setOAuthState } from '@/lib/mail/oauth'
import { getUserId } from '@/lib/db/session'

export async function GET(req: NextRequest) {
  if (!MAIL_INTEGRATIONS_ENABLED) return mailIntegrationsDisabled()
  if (!GOOGLE_CLIENT_ID) {
    return NextResponse.json(
      { error: 'Gmail OAuth är inte konfigurerat. Lägg till GOOGLE_CLIENT_ID i .env.local' },
      { status: 501 }
    )
  }

  // Endast inloggade användare kan koppla ett mailkonto
  if (!await getUserId(req)) {
    return NextResponse.redirect(`${BASE_URL}/?error=gmail_auth_misslyckades`)
  }

  // state = slumpmässigt engångsvärde (CSRF-skydd), bundet till webbläsaren via cookie
  const state = newOAuthState()
  const res = NextResponse.redirect(gmailAuthUrl(state))
  setOAuthState(res, 'gmail', state)
  return res
}
