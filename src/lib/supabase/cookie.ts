/**
 * The session cookie. Only the server reads it (this app has no Supabase client in the browser),
 * so scripts on the page can't: httpOnly keeps a stolen script from becoming a stolen account.
 */
export const SESSION_COOKIE = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: !!process.env.VERCEL,
  path: '/',
}
