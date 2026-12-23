import { NextResponse, type NextRequest } from 'next/server'
import { getMe } from '@/lib/auth'
import { asUser, isPostgresError } from '@/lib/db'
import { isUuid } from '@/lib/data'
import type { ListGame } from '@/lib/types'

// Your own score on a group's game, for the score panel in the chat. Only yours: everyone
// else's stay where blind scoring is applied, on the board and the game page.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ listId: string; gameId: string }> }) {
  const { listId, gameId } = await params
  const me = await getMe()
  if (!me) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  if (!isUuid(listId) || !/^\d{1,15}$/.test(gameId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const mine = await asUser(me.id, async (tx) => {
      const [row] = await tx<{ g: ListGame }[]>`select public.list_game(${listId}::uuid, ${gameId}::bigint) as g`
      return row.g.mine
    })
    return NextResponse.json(
      { before: mine.before, after: mine.after, canPlay: mine.can_play },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (e) {
    if (isPostgresError(e) && (e.code === 'P0002' || e.code === '28000')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    throw e
  }
}
