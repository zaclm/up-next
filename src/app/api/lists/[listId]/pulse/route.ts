import { NextResponse, type NextRequest } from 'next/server'
import { getMe } from '@/lib/auth'
import { asUser, isPostgresError } from '@/lib/db'
import { isUuid, listPulse } from '@/lib/data'

// "Did anything change in this group?" An open group page asks every few seconds and reloads
// itself when the answer differs from what it shows (src/components/live.tsx).
export async function GET(_request: NextRequest, { params }: { params: Promise<{ listId: string }> }) {
  const { listId } = await params
  const me = await getMe()
  if (!me) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  if (!isUuid(listId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const v = await asUser(me.id, (tx) => listPulse(tx, listId))
    return NextResponse.json({ v }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (isPostgresError(e) && (e.code === 'P0002' || e.code === '28000')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    throw e
  }
}
