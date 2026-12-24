// A small in-memory limit for this server only: no database work, so it suits things that
// happen all the time (an open chat asking for news, every button press). Free of server-only
// imports so tests can load it.

const windows = new Map<string, { until: number; hits: number }>()

/** Counts one try; false once there were more than `max` within `seconds`. */
export function burst(key: string, max: number, seconds: number, now = Date.now()): boolean {
  const w = windows.get(key)
  if (!w || w.until <= now) {
    if (windows.size > 5000) {
      for (const [k, v] of windows) if (v.until <= now) windows.delete(k)
      if (windows.size > 5000) windows.clear()
    }
    windows.set(key, { until: now + seconds * 1000, hits: 1 })
    return true
  }
  w.hits++
  return w.hits <= max
}
