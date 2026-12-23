import type { Board, BoardCard } from './types'

// The group chat, built from the board the database already returns. Scores in it are the
// ones list_board let through, so blind scoring holds here exactly as on the scoreboard.

export type ThreadSection = 'unscored' | 'ranked' | 'waiting' | 'blocked' | 'played'

export type ThreadAuthor = { id: string | null; name: string | null; hue: number; avatar_url: string | null; is_me: boolean }

export type ThreadGame = {
  id: number
  title: string
  cover_url: string | null
  section: ThreadSection
  is_new: boolean
  scored_count: number
  member_count: number
  me_scored: boolean
  /** Your own score, once you gave one. */
  mine: number | null
  /** The group's score; null until you scored the game. */
  group_score: number | null
  cant_play: string[]
}

export type ThreadItem =
  | { kind: 'game'; key: string; at: string; by: ThreadAuthor; game: ThreadGame }
  | { kind: 'played'; key: string; at: string; id: number; title: string }

/** What the chat shows, in order: single games, games added in one go, "played together" lines. */
export type ThreadRow =
  | { kind: 'game'; key: string; at: string; by: ThreadAuthor; game: ThreadGame; first: boolean }
  | { kind: 'pack'; key: string; at: string; by: ThreadAuthor; games: ThreadGame[]; first: boolean }
  | { kind: 'played'; key: string; at: string; id: number; title: string }

/** Every game in the group once, oldest first, plus a line for each game played together. */
export function threadItems(board: Pick<Board, 'members' | 'ranked' | 'waiting' | 'blocked' | 'needs_score' | 'played'>): ThreadItem[] {
  const people = new Map(board.members.map((m) => [m.id, m]))
  const seen = new Set<number>()
  const items: ThreadItem[] = []

  const add = (cards: BoardCard[], section: ThreadSection) => {
    for (const c of cards) {
      if (seen.has(c.id)) continue
      seen.add(c.id)
      const m = c.added_by ? people.get(c.added_by) : undefined
      items.push({
        kind: 'game',
        key: `g${c.id}`,
        at: c.added_at,
        // Someone who left the group keeps their name on the games they added.
        by: {
          id: c.added_by,
          name: m?.name ?? c.added_by_name,
          hue: m?.hue ?? 210,
          avatar_url: m?.avatar_url ?? null,
          is_me: m?.is_me ?? false,
        },
        game: {
          id: c.id,
          title: c.title,
          cover_url: c.cover_url,
          section: section === 'blocked' && !c.me_scored ? 'unscored' : section,
          is_new: c.is_new,
          scored_count: c.scored_count,
          member_count: c.member_count,
          me_scored: c.me_scored,
          mine: c.scores?.find((s) => s.is_me)?.personal ?? null,
          group_score: c.group_score,
          cant_play: c.cant_play,
        },
      })
      if (c.status === 'played' && c.played_at) {
        items.push({ kind: 'played', key: `p${c.id}`, at: c.played_at, id: c.id, title: c.title })
      }
    }
  }
  add(board.needs_score, 'unscored')
  add(board.ranked, 'ranked')
  add(board.waiting, 'waiting')
  add(board.blocked, 'blocked')
  add(board.played, 'played')

  return items.sort((a, b) => time(a.at) - time(b.at) || rank(a) - rank(b) || idOf(a) - idOf(b))
}

const time = (iso: string) => new Date(iso).getTime()
const rank = (i: ThreadItem) => (i.kind === 'game' ? 0 : 1)
const idOf = (i: ThreadItem) => (i.kind === 'game' ? i.game.id : i.id)
const sameAuthor = (a: ThreadAuthor, b: ThreadAuthor) => (a.id !== null || b.id !== null ? a.id === b.id : a.name === b.name)

/** Games one person added within this long of each other count as added in one go. */
const BURST_MS = 90_000
/** From this many on, a burst becomes one message that opens on tap. */
const PACK_FROM = 4
/** The name shows again after a pause this long, even if the same person posts again. */
const NAME_AGAIN_MS = 10 * 60_000

/** Folds a whole category or library added at once into one message, so it can't flood the chat. */
export function threadRows(items: ThreadItem[]): ThreadRow[] {
  const rows: ThreadRow[] = []
  let last: { by: ThreadAuthor; at: number } | null = null
  let i = 0
  while (i < items.length) {
    const it = items[i]
    if (it.kind === 'played') {
      rows.push(it)
      last = null
      i++
      continue
    }
    const burst = [it]
    let next = items[i + 1]
    while (next && next.kind === 'game' && sameAuthor(next.by, it.by) && time(next.at) - time(burst[burst.length - 1].at) <= BURST_MS) {
      burst.push(next)
      next = items[i + burst.length]
    }
    const first = !last || !sameAuthor(last.by, it.by) || time(it.at) - last.at > NAME_AGAIN_MS
    if (burst.length >= PACK_FROM) {
      rows.push({ kind: 'pack', key: `b${it.game.id}`, at: it.at, by: it.by, games: burst.map((b) => b.game), first })
    } else {
      burst.forEach((b, n) => rows.push({ ...b, first: n === 0 && first }))
    }
    last = { by: it.by, at: time(burst[burst.length - 1].at) }
    i += burst.length
  }
  return rows
}

/** Calendar day in a time zone, as YYYY-MM-DD, to split the chat into days. */
export function dayKey(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
}
