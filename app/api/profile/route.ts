import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { queryOne } from '@/lib/db'
import { serviceUnavailable } from '@/lib/usage'
import { CompanyProfile } from '@/lib/types'
import { logServerError } from '@/lib/log'

// Företagsprofilen (steg 1) per inloggad användare. Återanvänds vid kommande sökningar.

interface ProfileRow { company_name: string; description: string; target_audience: string; city: string }

const toProfile = (r: ProfileRow): CompanyProfile =>
  ({ companyName: r.company_name, companyDescription: r.description, targetAudience: r.target_audience, companyCity: r.city })

export async function GET(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })
  try {
    const row = await queryOne<ProfileRow>(
      'SELECT company_name, description, target_audience, city FROM company_profiles WHERE user_id = $1', [userId]
    )
    return NextResponse.json({ profile: row ? toProfile(row) : null })
  } catch (err) {
    logServerError('/api/profile', err)
    return serviceUnavailable()
  }
}

export async function PUT(req: NextRequest) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Ingen session' }, { status: 401 })

  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const text = (key: string, max: number) => (typeof body[key] === 'string' ? (body[key] as string).trim().slice(0, max) : '')
  const profile: CompanyProfile = {
    companyName: text('companyName', 200),
    companyDescription: text('companyDescription', 1000),
    targetAudience: text('targetAudience', 500),
    companyCity: text('companyCity', 100),
  }
  if (!profile.companyName || !profile.companyDescription || !profile.targetAudience) {
    return NextResponse.json({ error: 'Fyll i företagsnamn, vad du säljer och vilka kunder du vill nå.' }, { status: 400 })
  }

  try {
    const row = await queryOne<ProfileRow>(
      `INSERT INTO company_profiles (user_id, company_name, description, target_audience, city) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE
         SET company_name = $2, description = $3, target_audience = $4, city = $5, updated_at = NOW()
       RETURNING company_name, description, target_audience, city`,
      [userId, profile.companyName, profile.companyDescription, profile.targetAudience, profile.companyCity]
    )
    return NextResponse.json({ profile: toProfile(row!) })
  } catch (err) {
    logServerError('/api/profile', err)
    return serviceUnavailable()
  }
}
