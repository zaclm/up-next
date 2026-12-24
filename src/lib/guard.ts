import 'server-only'
import { createHmac, hkdfSync } from 'node:crypto'
import { headers } from 'next/headers'
import { db } from './db'
import { databaseUrl } from './env'
import { burst } from './burst'

// Limits on how often something may be tried, and the security log.
//
// Counters live in the database (public.rate_limits), so they hold across every server Vercel
// starts. The log goes to two places: Vercel's own log (kept an hour on the free plan) and
// public.security_events (kept 30 days). Neither ever gets a password, token, email or IP
// address: people and addresses are written as keyed fingerprints.

const keys = new Map<string, Buffer>()

/** A key only this server knows, one per purpose, so no extra setting is needed. */
export function serverKey(purpose: string): Buffer {
  let key = keys.get(purpose)
  if (!key) {
    key = Buffer.from(hkdfSync('sha256', databaseUrl(), 'up-next', purpose, 32))
    keys.set(purpose, key)
  }
  return key
}

/** Same input, same fingerprint; no way back to the input without the server's key. */
export function fingerprint(value: string) {
  return createHmac('sha256', serverKey('fingerprint')).update(value).digest('hex').slice(0, 16)
}

/** Fingerprint of the visitor's address. Vercel sets these headers itself; visitors can't. */
export async function sourceOf(): Promise<string> {
  try {
    const h = await headers()
    return fingerprint(h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local')
  } catch {
    return 'unknown'
  }
}

type Detail = Record<string, string | number | boolean | null>

export async function logEvent(event: string, detail: Detail = {}, userId: string | null = null, source?: string): Promise<void> {
  const from = source ?? (await sourceOf())
  console.log('[security]', JSON.stringify({ event, user: userId, source: from, ...detail }))
  // A flood of events must not become a flood of writes.
  if (!burst('security-log', 60, 60)) return
  try {
    await db()`select public.log_security_event(${event}, ${userId}::uuid, ${from}, ${db().json(detail)}::jsonb)`
  } catch (e) {
    console.error('[security] not saved:', (e as Error).message)
  }
}

export const LIMITS = {
  search: { max: 60, seconds: 60 },
  signInPerAccount: { max: 10, seconds: 600 },
  signInPerPlace: { max: 40, seconds: 600 },
  signUp: { max: 6, seconds: 3600 },
  inviteCode: { max: 20, seconds: 600 },
  invite: { max: 40, seconds: 86_400 },
  inviteEmailTo: { max: 5, seconds: 86_400 },
  reminderEmailTo: { max: 10, seconds: 86_400 },
  steamSync: { max: 5, seconds: 600 },
  connect: { max: 10, seconds: 600 },
  addGame: { max: 60, seconds: 600 },
  createGroup: { max: 20, seconds: 86_400 },
  picture: { max: 20, seconds: 3600 },
} as const

export type LimitName = keyof typeof LIMITS

const blockedUntil = new Map<string, number>()

/**
 * Counts one try of `name` by `who`; false once there were too many in the window. If the
 * counter can't be read the try goes through: a limit must never be what breaks the app.
 */
export async function allow(name: LimitName, who: string, userId: string | null = null): Promise<boolean> {
  const { max, seconds } = LIMITS[name]
  const key = `${name}:${who}`
  const until = blockedUntil.get(key)
  if (until && until > Date.now()) return false
  try {
    const [r] = await db()<{ hits: number; seconds_left: number }[]>`select * from public.take_limit(${key}, ${seconds})`
    if (r.hits <= max) return true
    // Remembered here, so someone hammering a blocked action stops costing database work.
    if (blockedUntil.size > 2000) blockedUntil.clear()
    blockedUntil.set(key, Date.now() + r.seconds_left * 1000)
    if (r.hits === max + 1) await logEvent('too_many', { what: name }, userId)
    return false
  } catch (e) {
    console.error('[limit] not counted:', (e as Error).message)
    return true
  }
}
