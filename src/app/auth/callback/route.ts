import { NextResponse, type NextRequest } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createSupabaseServer } from '@/lib/supabase/server'
import { safePath } from '@/lib/format'
import { allow, logEvent, sourceOf } from '@/lib/guard'

// /login shows its own words for these, never text taken from the address: otherwise anyone
// could make a link to this site that says whatever they like.
type Problem = 'cancelled' | 'expired' | 'failed'

const OTP_TYPES: EmailOtpType[] = ['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email']

// Discord sign-in and email confirmation links both land here.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const next = safePath(searchParams.get('next'))
  const fail = async (problem: Problem, why: string) => {
    if (problem !== 'cancelled') await logEvent('sign_in_link_failed', { why })
    return NextResponse.redirect(new URL(`/login?error=${problem}`, origin))
  }
  const reason = (error: { code?: string }): Problem => (/expired|flow_state|otp/.test(error.code ?? '') ? 'expired' : 'failed')
  if (!(await allow('signInPerPlace', await sourceOf()))) return fail('failed', 'too many')
  const supabase = await createSupabaseServer()

  const code = searchParams.get('code')
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) return NextResponse.redirect(new URL(next, origin))
    return fail(reason(error), error.code ?? 'code')
  }

  const tokenHash = searchParams.get('token_hash')
  const type = OTP_TYPES.find((t) => t === searchParams.get('type'))
  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
    if (!error) return NextResponse.redirect(new URL(next, origin))
    return fail(reason(error), error.code ?? 'token')
  }

  if (searchParams.get('error') === 'access_denied') {
    return fail(searchParams.get('error_code') === 'otp_expired' ? 'expired' : 'cancelled', 'denied')
  }
  return fail('failed', 'provider')
}
