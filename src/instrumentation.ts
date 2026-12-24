import type { Instrumentation } from 'next'

/**
 * Every crash on the server gets a line in the security log (kept 30 days), because Vercel's
 * own log only lasts an hour on the free plan. "id" is the error id the player sees.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME === 'edge' || context.routeType === 'proxy') return
  const { logEvent } = await import('@/lib/guard')
  const e = err as { message?: unknown; digest?: unknown; code?: unknown }
  await logEvent(
    'server_error',
    {
      id: String(e?.digest ?? ''),
      code: String(e?.code ?? ''),
      // Addresses and anything after "?" can hold personal things; the route's pattern can't.
      where: `${request.method} ${context.routePath}`,
      message: String(e?.message ?? err).replace(/[^\s@]+@[^\s@]+/g, '[address]').slice(0, 300),
    },
    null,
    'server',
  )
}
