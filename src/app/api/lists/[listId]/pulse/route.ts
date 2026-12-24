import { NextResponse, type NextRequest } from 'next/server'
import { sessionUserId } from '@/lib/auth'
import { burst } from '@/lib/burst'
import { asUser, isPostgresError } from '@/lib/db'
import { isUuid, listPulse } from '@/lib/data'

// "Did anything change in this group?" An open group page asks every few seconds and reloads
// itself when the answer differs from what it shows (src/components/live.tsx).
export async function GET(_request: NextRequest, { params }: { params: Promise<{ listId: string }> }) {
  const { listId } = await params
  const uid = await sessionUserId()
  if (!uid) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  // An open chat asks about 8 times a minute; this leaves room for several.
  if (!burst(`pulse:${uid}`, 60, 60)) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } })
  if (!isUuid(listId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const v = await asUser(uid, (tx) => listPulse(tx, listId))
    return NextResponse.json({ v }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (isPostgresError(e) && (e.code === 'P0002' || e.code === '28000')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    throw e
  }
}
