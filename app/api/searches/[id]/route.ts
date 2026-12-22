import { NextRequest, NextResponse } from 'next/server'
import { getUserId } from '@/lib/db/session'
import { deleteLeadSearch, getLeadSearch } from '@/lib/leadSearches'
import { serviceUnavailable } from '@/lib/usage'
import { logServerError } from '@/lib/log'

// En egen sökning: öppnas utan krediter och utan nya anrop till SCB eller andra tjänster, eller raderas.
// Andras sökningar, ogiltiga id och sökningar äldre än 30 dagar ger 404.
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }
const notFound = () => NextResponse.json({ error: 'Sökningen hittades inte.' }, { status: 404 })

export async function GET(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in.' }, { status: 401 })
  const { id } = await ctx.params
  try {
    const search = await getLeadSearch(userId, id)
    return search ? NextResponse.json(search) : notFound()
  } catch (err) {
    logServerError('/api/searches/[id]', err)
    return serviceUnavailable()
  }
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const userId = await getUserId(req)
  if (!userId) return NextResponse.json({ error: 'Logga in.' }, { status: 401 })
  const { id } = await ctx.params
  try {
    return (await deleteLeadSearch(userId, id)) ? NextResponse.json({ ok: true }) : notFound()
  } catch (err) {
    logServerError('/api/searches/[id]', err)
    return serviceUnavailable()
  }
}
