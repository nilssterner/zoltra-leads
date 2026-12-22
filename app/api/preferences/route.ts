import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { EmailSettings, TONES, LENGTHS, LANGUAGES } from '@/lib/types'
import { serviceUnavailable } from '@/lib/usage'
import { logServerError } from '@/lib/log'

// Mejlgeneratorns inställningar (ton, längd, språk) per inloggad användare.

interface PreferencesRow {
  email_tone: EmailSettings['tone']
  email_length: EmailSettings['length']
  email_language: EmailSettings['language']
}

const toSettings = (row: PreferencesRow): EmailSettings =>
  ({ tone: row.email_tone, length: row.email_length, language: row.email_language })

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })

  try {
    const row = await queryOne<PreferencesRow>(
      'SELECT email_tone, email_length, email_language FROM user_preferences WHERE user_id = $1',
      [userId]
    )
    return NextResponse.json({ settings: row ? toSettings(row) : null })
  } catch (err) {
    logServerError('/api/preferences', err)
    return serviceUnavailable()
  }
}

export async function PUT(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })

  const body = await req.json().catch(() => ({})) as Partial<Record<keyof EmailSettings, unknown>>
  const valid = (TONES as readonly unknown[]).includes(body.tone)
    && (LENGTHS as readonly unknown[]).includes(body.length)
    && (LANGUAGES as readonly unknown[]).includes(body.language)
  if (!valid) return NextResponse.json({ error: 'Ogiltiga inställningar' }, { status: 400 })

  try {
    const row = await queryOne<PreferencesRow>(
      `INSERT INTO user_preferences (user_id, email_tone, email_length, email_language) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE
         SET email_tone = $2, email_length = $3, email_language = $4, updated_at = NOW()
       RETURNING email_tone, email_length, email_language`,
      [userId, body.tone, body.length, body.language]
    )
    return NextResponse.json({ settings: toSettings(row!) })
  } catch (err) {
    logServerError('/api/preferences', err)
    return serviceUnavailable()
  }
}
