export const MINUTE = 60_000

/**
 * How long to wait before asking again. Quick while someone is using the page, slower once
 * nobody has touched it for a while, and not at all after half an hour: a chat left open on a
 * PC overnight would otherwise ask thousands of times for nothing. A touch wakes it up.
 */
export function pace(idleMs: number): number | null {
  if (idleMs < 3 * MINUTE) return 8_000
  if (idleMs < 10 * MINUTE) return 20_000
  if (idleMs < 30 * MINUTE) return MINUTE
  return null
}
