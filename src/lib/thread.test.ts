import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dayKey, isNewRow, linkParts, threadItems, threadRows, type ThreadItem } from './thread.ts'
import type { Board, BoardCard, ChatMessage, Member } from './types.ts'

const people: Member[] = ['zac', 'karim', 'omar'].map((id, i) => ({
  id, name: id, hue: i * 40, avatar_url: null, is_me: id === 'zac', is_creator: id === 'zac',
}))
const T0 = Date.parse('2026-12-01T18:00:00Z')
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString()

function card(id: number, by: string, sec: number, over: Partial<BoardCard> = {}): BoardCard {
  return {
    id, title: `Game ${id}`, cover_url: null, genres: [], status: 'active', added_by: by, added_by_name: by, added_at: at(sec),
    played_at: null, is_new: false, scored_count: 0, member_count: 3, needed: 2, me_scored: false, cant_play: [], rank: null,
    group_score: null, played_count: null, hype_count: null, scores: null, ...over,
  }
}
const board = (b: Partial<Board>) => ({ members: people, ranked: [], waiting: [], blocked: [], needs_score: [], played: [], ...b })
const ids = (items: ThreadItem[]) => items.map((i) => i.key)

test('oldest first, whatever section a game sits in', () => {
  const items = threadItems(board({ needs_score: [card(3, 'omar', 300)], ranked: [card(1, 'zac', 0, { me_scored: true })], waiting: [card(2, 'karim', 100, { me_scored: true })] }))
  assert.deepEqual(ids(items), ['g1', 'g2', 'g3'])
})

test('a game that is both blocked and unscored appears once, asking for a score', () => {
  const c = card(7, 'karim', 0, { cant_play: ['omar'] })
  const items = threadItems(board({ needs_score: [c], blocked: [c] }))
  assert.equal(items.length, 1)
  assert.equal(items[0].kind === 'game' && items[0].game.section, 'unscored')
})

test('numbers stay hidden on a game you have not scored', () => {
  const [i] = threadItems(board({ needs_score: [card(1, 'karim', 0, { scored_count: 2 })] }))
  assert.ok(i.kind === 'game')
  assert.equal(i.game.mine, null)
  assert.equal(i.game.group_score, null)
})

test('playing a game together adds a line at the time it was played', () => {
  const items = threadItems(board({ played: [card(1, 'zac', 0, { status: 'played', played_at: at(900) })], needs_score: [card(2, 'omar', 500)] }))
  assert.deepEqual(ids(items), ['g1', 'g2', 'p1'])
})

test('someone who left the group keeps their name', () => {
  const [i] = threadItems(board({ needs_score: [card(1, 'gone', 0, { added_by_name: 'Mehdi' })] }))
  assert.ok(i.kind === 'game')
  assert.equal(i.by.name, 'Mehdi')
})

test('a whole category added at once becomes one message', () => {
  const rows = threadRows(threadItems(board({ needs_score: Array.from({ length: 12 }, (_, n) => card(n + 1, 'karim', 0)).concat(card(50, 'omar', 5)) })))
  assert.deepEqual(rows.map((r) => r.kind), ['pack', 'game'])
  assert.equal(rows[0].kind === 'pack' && rows[0].games.length, 12)
})

test('three games in a row stay three messages, with the name once', () => {
  const rows = threadRows(threadItems(board({ needs_score: [card(1, 'karim', 0), card(2, 'karim', 20), card(3, 'karim', 40)] })))
  assert.deepEqual(rows.map((r) => r.kind === 'game' && r.first), [true, false, false])
})

test('the name comes back after a long pause, or after someone else', () => {
  const rows = threadRows(threadItems(board({ needs_score: [card(1, 'karim', 0), card(2, 'karim', 3600), card(3, 'omar', 3700), card(4, 'karim', 3800)] })))
  assert.deepEqual(rows.map((r) => r.kind === 'game' && r.first), [true, true, true, true])
})

const text = (id: number, by: string, sec: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id, body: `text ${id}`, at: at(sec), user_id: by, name: by, hue: 0, avatar_url: null, is_me: by === 'zac', is_new: false, can_delete: by === 'zac', ...over,
})

test('texts and games mix by time, and share one name when the same person posts both', () => {
  const rows = threadRows(threadItems(board({ needs_score: [card(1, 'karim', 0), card(2, 'omar', 200)] }), [text(1, 'karim', 30), text(2, 'karim', 60)]))
  assert.deepEqual(rows.map((r) => r.key), ['g1', 'm1', 'm2', 'g2'])
  assert.deepEqual(rows.map((r) => r.kind !== 'played' && r.first), [true, false, false, true])
})

test('a text between bulk-added games keeps its place', () => {
  const games = Array.from({ length: 6 }, (_, n) => card(n + 1, 'karim', n < 5 ? 0 : 50))
  const rows = threadRows(threadItems(board({ needs_score: games }), [text(1, 'omar', 20)]))
  assert.deepEqual(rows.map((r) => r.kind), ['pack', 'text', 'game'])
})

test('a new text counts as new', () => {
  const rows = threadRows(threadItems(board({}), [text(1, 'karim', 0), text(2, 'karim', 5, { is_new: true })]))
  assert.deepEqual(rows.map(isNewRow), [false, true])
})

test('links in a text: only web addresses, without the punctuation around them', () => {
  assert.deepEqual(linkParts('look (https://youtu.be/abc?x=1), good?'), [
    { text: 'look (', href: null },
    { text: 'https://youtu.be/abc?x=1', href: 'https://youtu.be/abc?x=1' },
    { text: '), good?', href: null },
  ])
  // Cyrillic "а": spelled out, so it can't pass for the real site. And no link that leads elsewhere.
  assert.deepEqual(linkParts('https://\u0430pple.com/x'), [{ text: 'https://xn--pple-43d.com/x', href: 'https://xn--pple-43d.com/x' }])
  assert.deepEqual(linkParts('https://google.com@evil.example/x'), [{ text: 'https://google.com@evil.example/x', href: null }])
  assert.deepEqual(linkParts('javascript:alert(1) data:text/html,x'), [{ text: 'javascript:alert(1) data:text/html,x', href: null }])
  assert.deepEqual(linkParts('شوف https://roblox.com/games/1، زوينة').map((p) => p.href), [null, 'https://roblox.com/games/1', null])
})

test('days follow the reader’s time zone', () => {
  const late = Date.parse('2026-12-23T23:30:00Z')
  assert.equal(dayKey(late, 'UTC'), '2026-12-23')
  assert.equal(dayKey(late, 'Europe/Paris'), '2026-12-24')
})
