import { NextRequest, NextResponse } from 'next/server'

function buildCorsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get('origin') || ''
  const isChromeExt = origin.startsWith('chrome-extension://')
  return {
    'Access-Control-Allow-Origin': isChromeExt ? origin : '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    ...(isChromeExt ? { 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' } : {}),
  }
}

const EXTENSION_ROUTES = new Set([
  '/api/leads/enrich-from-extension',
  '/api/captured-posts',
  '/api/contacts',
  '/api/contacts/by-profile',
  '/api/inbox/sync',
  '/api/linkedin-actions',
])

function isExtensionRoute(pathname: string) {
  return (
    pathname.startsWith('/api/extension/') ||
    pathname.startsWith('/api/linkedin-actions/') ||
    EXTENSION_ROUTES.has(pathname)
  )
}

export function middleware(req: NextRequest) {
  if (!isExtensionRoute(req.nextUrl.pathname)) return NextResponse.next()

  const headers = buildCorsHeaders(req)

  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new NextResponse(null, { status: 204, headers })
  }

  const res = NextResponse.next()
  Object.entries(headers).forEach(([k, v]) => res.headers.set(k, v))
  return res
}

export const config = {
  matcher: [
    '/api/extension/:path*',
    '/api/linkedin-actions',
    '/api/linkedin-actions/:path*',
    '/api/leads/enrich-from-extension',
    '/api/captured-posts',
    '/api/contacts',
    '/api/contacts/by-profile',
    '/api/inbox/sync',
  ],
}
