import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { SESSION_COOKIE } from '@/lib/supabase/cookie'

function isPublic(pathname: string) {
  return pathname === '/login' || pathname.startsWith('/auth/')
}

function toLogin(request: NextRequest) {
  const url = request.nextUrl.clone()
  url.pathname = '/login'
  url.search = ''
  const next = request.nextUrl.pathname + request.nextUrl.search
  if (next !== '/') url.searchParams.set('next', next)
  return NextResponse.redirect(url)
}

/** Keeps the Supabase session fresh and sends signed-out visitors to /login. */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  if (process.env.AUTH_MODE === 'dev' && !process.env.VERCEL) {
    if (!isPublic(pathname) && !request.cookies.get('upnext_dev_uid')) {
      return toLogin(request)
    }
    return NextResponse.next()
  }

  let response = NextResponse.next({ request })
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return response

  const supabase = createServerClient(url, key, {
    cookieOptions: SESSION_COOKIE,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        toSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
      },
    },
  })

  const { data } = await supabase.auth.getUser()
  if (!data.user && !isPublic(pathname)) {
    return toLogin(request)
  }
  return response
}

export const config = {
  // Not /api/: each API route checks the session itself, so doing it here too would only double
  // the work of every request an open chat makes.
  matcher: ['/((?!api/|_next/static|_next/image|favicon.ico|icon.svg|manifest.webmanifest|dev-covers/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2?)$).*)'],
}
