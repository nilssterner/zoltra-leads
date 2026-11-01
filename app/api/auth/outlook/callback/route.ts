import { MAIL_INTEGRATIONS_ENABLED, mailIntegrationsDisabled } from '@/lib/features'
import { NextRequest, NextResponse } from 'next/server'
import { exchangeOutlookCode, BASE_URL, readOAuthCallback, clearOAuthState } from '@/lib/mail/oauth'
import { query } from '@/lib/db'

function fail() {
  const res = NextResponse.redirect(`${BASE_URL}/?error=outlook_auth_misslyckades`)
  clearOAuthState(res, 'outlook')
  return res
}

export async function GET(req: NextRequest) {
  if (!MAIL_INTEGRATIONS_ENABLED) return mailIntegrationsDisabled()
  // Kräver giltig state (CSRF) och inloggad användare; kontot kopplas till användarens id
  const callback = await readOAuthCallback(req, 'outlook')
  if (!callback) return fail()
  const { code, userId } = callback

  try {
    const { access_token, refresh_token, expires_in, email } = await exchangeOutlookCode(code)
    const expiresAt = new Date(Date.now() + expires_in * 1000).toISOString()

    await query(
      `INSERT INTO connected_accounts (user_id, provider, email, access_token, refresh_token, expires_at)
       VALUES ($1, 'outlook', $2, $3, $4, $5)
       ON CONFLICT (user_id, provider)
       DO UPDATE SET email=$2, access_token=$3, refresh_token=$4, expires_at=$5`,
      [userId, email, access_token, refresh_token, expiresAt]
    )

    const res = NextResponse.redirect(`${BASE_URL}/?connected=outlook`)
    clearOAuthState(res, 'outlook')
    return res
  } catch (err) {
    console.error('Outlook OAuth callback fel:', err)
    return fail()
  }
}
