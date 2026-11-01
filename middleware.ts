import { NextRequest, NextResponse } from 'next/server'

// Skydd mot CSRF för Zoltras egna API-rutter: anrop som ändrar data måste komma från Zoltras egen sida.
// Better Auth (/api/auth/*) kontrollerar ursprung själv. Anrop helt utan Origin och Sec-Fetch-Site
// kommer inte från en webbläsare och kan därför inte bära en annan användares cookie.

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function allowedHosts(req: NextRequest): Set<string> {
  const hosts = new Set<string>()
  const host = req.headers.get('host')
  if (host) hosts.add(host)
  for (const url of [process.env.BETTER_AUTH_URL, process.env.NEXT_PUBLIC_BASE_URL]) {
    try { if (url) hosts.add(new URL(url).host) } catch { /* ogiltig adress ignoreras */ }
  }
  return hosts
}

export function isCrossSiteMutation(req: NextRequest): boolean {
  if (SAFE_METHODS.has(req.method)) return false
  if (req.headers.get('sec-fetch-site') === 'cross-site') return true
  const origin = req.headers.get('origin')
  if (!origin) return false
  try {
    return !allowedHosts(req).has(new URL(origin).host)
  } catch {
    return true
  }
}

export function middleware(req: NextRequest) {
  if (isCrossSiteMutation(req)) {
    return NextResponse.json({ error: 'Otillåtet ursprung.' }, { status: 403 })
  }
  return NextResponse.next()
}

export const config = {
  matcher: ['/api/((?!auth/).*)'],
}
