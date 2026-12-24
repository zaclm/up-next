import 'server-only'
import { notFound, redirect } from 'next/navigation'
import { asUser, isPostgresError, type Tx } from './db'
import { requireMe } from './auth'
import type { Board, ChatMessage, Connections, FriendSuggestion, Library, ListGame, ListInvite, ListSummary, QueueItem, SteamNudge } from './types'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Turns database errors into the right page outcome (404 or sign-in). */
async function read<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (isPostgresError(e)) {
      if (e.code === 'P0002') notFound()
      if (e.code === '28000') redirect('/login')
    }
    throw e
  }
}

export async function getBoard(listId: string): Promise<Board> {
  if (!UUID.test(listId)) notFound()
  const me = await requireMe(`/lists/${listId}`)
  return read(() => asUser(me.id, (tx) => readBoard(tx, listId)))
}

async function readBoard(tx: Tx, listId: string): Promise<Board> {
  const [row] = await tx<{ b: Board }[]>`select public.list_board(${listId}::uuid) as b`
  return row.b
}

export type Chat = { has_more: boolean; messages: ChatMessage[] }

/**
 * The board, the chat's latest messages and the group's pulse, for the open group page. The
 * pulse is read first: a change that lands in between makes the next check differ, so it
 * can't be missed.
 */
export async function getGroup(listId: string, messageLimit: number): Promise<{ board: Board; chat: Chat; pulse: string }> {
  if (!UUID.test(listId)) notFound()
  const me = await requireMe(`/lists/${listId}`)
  return read(() =>
    asUser(me.id, async (tx) => {
      const pulse = await listPulse(tx, listId)
      const board = await readBoard(tx, listId)
      const [row] = await tx<{ c: Chat }[]>`select public.list_messages_of(${listId}::uuid, ${messageLimit}::int) as c`
      return { board, chat: row.c, pulse }
    }),
  )
}

/**
 * A short fingerprint of everything the group page shows: games, messages, scores, members.
 * An open page asks for it every few seconds and reloads only when it changed. It says that
 * something changed, never what, so it gives no score away. Members only.
 */
export async function listPulse(tx: Tx, listId: string): Promise<string> {
  await tx`select public.require_member(${listId}::uuid)`
  const [row] = await tx<{ v: string }[]>`
    select md5(concat_ws('|',
      (select concat_ws(':', l.name, l.playable_only, l.image_updated_at) from public.lists l where l.id = ${listId}::uuid),
      (select concat_ws(':', count(*), max(m.joined_at)) from public.list_members m where m.list_id = ${listId}::uuid),
      (select string_agg(concat_ws(':', g.game_id, g.status, g.added_at, g.played_at), ',' order by g.game_id)
         from public.list_games g where g.list_id = ${listId}::uuid),
      (select concat_ws(':', count(*), max(c.id)) from public.list_messages c where c.list_id = ${listId}::uuid),
      (select concat_ws(':', count(*), max(u.updated_at))
         from public.list_games g
         join public.list_members m on m.list_id = g.list_id
         join public.user_games u on u.user_id = m.user_id and u.game_id = g.game_id
        where g.list_id = ${listId}::uuid)
    )) as v`
  return row.v
}

export async function getListGame(listId: string, gameId: string): Promise<ListGame> {
  if (!UUID.test(listId) || !/^\d{1,15}$/.test(gameId)) notFound()
  const me = await requireMe()
  return read(() =>
    asUser(me.id, async (tx) => {
      const [row] = await tx<{ g: ListGame }[]>`select public.list_game(${listId}::uuid, ${gameId}::bigint) as g`
      return row.g
    }),
  )
}

export async function getMyLists(): Promise<ListSummary[]> {
  const me = await requireMe()
  return read(() =>
    asUser(me.id, async (tx) => {
      const [row] = await tx<{ l: ListSummary[] }[]>`select public.my_lists() as l`
      return row.l
    }),
  )
}

export async function getQueue(): Promise<QueueItem[]> {
  const me = await requireMe()
  return read(() =>
    asUser(me.id, async (tx) => {
      const [row] = await tx<{ q: QueueItem[] }[]>`select public.score_queue() as q`
      return row.q
    }),
  )
}

export async function getLibrary(): Promise<Library> {
  const me = await requireMe()
  return read(() =>
    asUser(me.id, async (tx) => {
      const [row] = await tx<{ l: Library }[]>`select public.my_library() as l`
      return row.l
    }),
  )
}

/** Runs one read-only database function as the signed-in player and returns its value. */
async function mine<T>(query: (tx: Parameters<Parameters<typeof asUser>[1]>[0]) => Promise<{ v: T }[]>): Promise<T> {
  const me = await requireMe()
  return read(() => asUser(me.id, async (tx) => (await query(tx))[0].v))
}

export const getConnections = () => mine<Connections>((tx) => tx`select public.my_connections() as v`)
export const getSteamNudges = () => mine<SteamNudge[]>((tx) => tx`select public.steam_nudges() as v`)
export const getFriendSuggestions = () => mine<FriendSuggestion[]>((tx) => tx`select public.friend_suggestions() as v`)
export const getInvites = () => mine<ListInvite[]>((tx) => tx`select public.my_invites() as v`)

export function isUuid(v: string) {
  return UUID.test(v)
}
