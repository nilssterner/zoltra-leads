import { NextResponse } from 'next/server'
import { isLocalDevelopment } from '@/lib/mockMode'
import { getDevOutbox } from '@/lib/mail/authEmail'

// Lokal testinkorg. Finns bara i testläge (next dev + ZOLTRA_MOCK_EXTERNAL=1), aldrig i produktion.
export const dynamic = 'force-dynamic'

export async function GET() {
  if (!isLocalDevelopment()) return NextResponse.json({ error: 'Hittades inte' }, { status: 404 })
  return NextResponse.json({ emails: getDevOutbox() })
}
