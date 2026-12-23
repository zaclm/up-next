'use client'

import Link from 'next/link'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { fmtScore } from '@/lib/format'
import { dayKey, threadRows, type ThreadAuthor, type ThreadGame, type ThreadItem, type ThreadRow } from '@/lib/thread'
import { joinNames } from '@/i18n/format'
import { intlLocale } from '@/i18n/config'
import { useT } from '@/i18n/client'
import { Avatar, Cover, Icon, btn, cx } from './ui'

const PAGE = 40
/** Counts as "reading the latest" within this many pixels of the end. */
const NEAR_END = 120

const noop = () => () => {}
/** The reader's time zone; UTC while the page is still the server's, so both agree at first. */
function useTimeZone() {
  return useSyncExternalStore(
    noop,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => 'UTC',
  )
}

type Props = { listId: string; items: ThreadItem[]; now: number; canInvite: boolean }

/** The group as a chat: every game added is a message, newest at the bottom. */
export function GroupChat({ listId, items, now, canInvite }: Props) {
  const t = useT()
  const timeZone = useTimeZone()
  const rows = useMemo(() => threadRows(items), [items])

  // The "New" line stays where it was when you opened the chat, although the server stops
  // calling those games new as soon as you've seen them.
  const firstNew = rows.find((r) => (r.kind === 'game' && r.game.is_new) || (r.kind === 'pack' && r.games.some((g) => g.is_new)))?.key ?? null
  const [line, setLine] = useState(firstNew)
  if (!line && firstNew) setLine(firstNew)
  useEffect(() => () => setLine(null), [])

  const lineAt = line ? rows.findIndex((r) => r.key === line) : -1
  // Long chats start with the last page of messages. The first one shown is remembered by its
  // key, so new messages at the end never push it out from under you.
  const [top, setTop] = useState(() => rows[Math.max(0, rows.length - PAGE)]?.key ?? null)
  const topAt = rows.findIndex((r) => r.key === top)
  const from = Math.max(0, Math.min(topAt >= 0 ? topAt : rows.length - PAGE, lineAt >= 0 ? lineAt - 5 : rows.length))
  const shown = rows.slice(from)

  const empty = rows.length === 0
  const box = useRef<HTMLDivElement>(null)
  const newLine = useRef<HTMLDivElement>(null)
  const height = useRef(0)
  const [away, setAway] = useState(false)

  // The box starts at the end on its own (column-reverse). Open at the "New" line instead
  // when it's further up than one screen.
  useLayoutEffect(() => {
    const el = box.current
    const mark = newLine.current
    if (!el) return
    if (mark) {
      const gap = mark.getBoundingClientRect().top - el.getBoundingClientRect().top
      if (gap < 0) el.scrollTop += gap - 12
    }
    // Follow the chat's height as it changes for other reasons (earlier games shown, a pack
    // opened), so the step below only counts what new messages add.
    height.current = el.scrollHeight
    const seen = new ResizeObserver(() => {
      height.current = el.scrollHeight
    })
    if (el.firstElementChild) seen.observe(el.firstElementChild)
    return () => seen.disconnect()
  }, [empty])

  // Messages arriving while you read further up must not push what you're reading.
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const grew = el.scrollHeight - height.current
    height.current = el.scrollHeight
    if (grew > 0 && el.scrollTop < -NEAR_END) el.scrollTop -= grew
  }, [items])

  let day = ''
  const today = dayKey(now, timeZone)
  const yesterday = dayKey(now - 86_400_000, timeZone)
  const dayLabel = (at: string) => {
    const key = dayKey(Date.parse(at), timeZone)
    if (key === day) return null
    day = key
    if (key === today) return t.chat.today
    if (key === yesterday) return t.chat.yesterday
    return new Date(at).toLocaleDateString(intlLocale(t.locale), {
      timeZone,
      day: 'numeric',
      month: 'long',
      year: key.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
    })
  }
  const clock = (at: string) => new Date(at).toLocaleTimeString(intlLocale(t.locale), { timeZone, hour: '2-digit', minute: '2-digit' })

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={box}
        onScroll={(e) => setAway(e.currentTarget.scrollTop < -NEAR_END * 3)}
        className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overscroll-contain [overflow-anchor:none]"
        tabIndex={0}
        role="region"
        aria-label={t.chat.label}
      >
        {empty ? (
          <div className="m-auto flex max-w-[300px] flex-col items-center gap-3 px-6 py-10 text-center">
            <h2 className="text-base font-semibold">{t.chat.emptyTitle}</h2>
            <p className="text-muted">{t.chat.emptyBody}</p>
            {canInvite && (
              <Link href={`/lists/${listId}/settings#invite`} className={btn.secondary}>
                <Icon.userPlus size={18} />
                {t.board.inviteFriends}
              </Link>
            )}
          </div>
        ) : (
          <ol className="flex flex-col px-4 pt-2 pb-3 lg:px-0">
            {from > 0 && (
              <li className="flex justify-center py-2">
                <button type="button" className={cx(btn.ghost, 'text-[13px]')} onClick={() => setTop(rows[Math.max(0, from - PAGE)].key)}>
                  {t.chat.earlier}
                </button>
              </li>
            )}
            {shown.map((r) => {
              const label = dayLabel(r.at)
              return (
                <li key={r.key} className="flex flex-col">
                  {label && <p className="self-center px-3 pt-4 pb-1 text-xs text-muted">{label}</p>}
                  {r.key === line && (
                    <div ref={newLine} className="flex items-center gap-3 pt-3 pb-1 text-xs font-semibold text-[#f87171]">
                      <span className="h-px flex-1 bg-[#5a2a2e]" />
                      {t.chat.newLine}
                      <span className="h-px flex-1 bg-[#5a2a2e]" />
                    </div>
                  )}
                  <Row row={r} listId={listId} time={clock(r.at)} afterLabel={!!label || r.key === line} />
                </li>
              )
            })}
          </ol>
        )}
      </div>
      {away && (
        <button
          type="button"
          aria-label={t.chat.latest}
          onClick={() => box.current?.scrollTo({ top: 0, behavior: 'smooth' })}
          className="absolute end-4 bottom-3 flex size-11 items-center justify-center rounded-full border border-line-strong bg-raised text-ink lg:end-0"
        >
          <Icon.chevronDown size={20} />
        </button>
      )}
    </div>
  )
}

function Row({ row, listId, time, afterLabel }: { row: ThreadRow; listId: string; time: string; afterLabel: boolean }) {
  const t = useT()
  if (row.kind === 'played') {
    return (
      <Link
        href={`/lists/${listId}/games/${row.id}`}
        className="mt-3 mb-1 flex min-h-8 max-w-full items-center gap-2 self-center rounded-full bg-surface px-3.5 text-[12.5px] text-muted hover:text-ink"
      >
        <Icon.check size={13} className="shrink-0 text-accent" />
        <span className="truncate">{t.chat.playedLine(row.title)}</span>
      </Link>
    )
  }
  const named = row.first || afterLabel
  const mine = row.by.is_me
  return (
    <div className={cx('flex flex-col gap-1', named ? 'pt-3' : 'pt-1.5', mine && 'items-end')}>
      {named && <Byline by={row.by} time={time} mine={mine} />}
      <div className={cx('flex w-full items-start gap-2', mine && 'justify-end')}>
        {!mine && <span className="w-7 shrink-0">{named && <Avatar name={row.by.name ?? '?'} hue={row.by.hue} url={row.by.avatar_url} size={28} />}</span>}
        <div className="w-[calc(100%-36px)] max-w-[380px] min-w-0">
          {row.kind === 'game' ? <GameMessage game={row.game} listId={listId} mine={mine} /> : <PackMessage games={row.games} listId={listId} mine={mine} />}
        </div>
      </div>
    </div>
  )
}

function Byline({ by, time, mine }: { by: ThreadAuthor; time: string; mine: boolean }) {
  const t = useT()
  return (
    <p className={cx('flex items-baseline gap-2 px-1 text-xs text-muted', !mine && 'ps-10')}>
      {!mine && (
        <span className="truncate font-medium text-soft">
          <bdi>{by.name ?? t.chat.someone}</bdi>
        </span>
      )}
      <time className="shrink-0 tnum">{time}</time>
    </p>
  )
}

const bubble = (mine: boolean) => cx('rounded-2xl', mine ? 'rounded-ee-md bg-raised' : 'rounded-ss-md bg-surface')

/** The whole message is one tap target: it opens the game, where you score it. */
function GameMessage({ game: g, listId, mine }: { game: ThreadGame; listId: string; mine: boolean }) {
  return (
    <Link href={`/lists/${listId}/games/${g.id}`} className={cx(bubble(mine), 'flex items-center gap-3 p-2.5 pe-3')}>
      <Cover src={g.cover_url} title={g.title} className="w-[46px] shrink-0 rounded-lg" />
      <GameLine game={g} />
    </Link>
  )
}

function GameLine({ game: g }: { game: ThreadGame }) {
  const t = useT()
  const scored = t.common.scoredOf(g.scored_count, g.member_count)
  const note = !g.me_scored
    ? scored
    : g.section === 'blocked'
      ? t.board.cant(joinNames(t.locale, g.cant_play))
      : `${t.chat.youGave(fmtScore(g.mine))} · ${scored}`
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="line-clamp-2 leading-5 font-semibold">
          <bdi>{g.title}</bdi>
        </span>
        <span className="truncate text-[12.5px] text-muted">{note}</span>
      </span>
      {g.me_scored ? (
        <span className={cx('shrink-0 font-display text-xl font-bold tnum', g.section === 'ranked' || g.section === 'played' ? 'text-accent' : 'text-muted')}>
          {fmtScore(g.group_score)}
        </span>
      ) : (
        <span className={cx(btn.score, 'shrink-0')}>{t.chat.score}</span>
      )}
    </>
  )
}

/** A whole category or library added at once: one message that opens on tap. */
function PackMessage({ games, listId, mine }: { games: ThreadGame[]; listId: string; mine: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const todo = games.filter((g) => !g.me_scored).length
  return (
    <div className={bubble(mine)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 p-2.5 pe-3 text-start">
        <span className="flex shrink-0">
          {games.slice(0, 3).map((g, i) => (
            <Cover key={g.id} src={g.cover_url} title={g.title} className={cx('w-[38px] rounded-md ring-2', mine ? 'ring-raised' : 'ring-surface', i > 0 && '-ms-5')} />
          ))}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold">{t.chat.addedMany(games.length)}</span>
          <span className={cx('truncate text-[12.5px]', todo ? 'text-accent' : 'text-muted')}>{todo ? t.chat.needYou(todo) : t.chat.allScored}</span>
        </span>
        <Icon.chevronDown size={18} className={cx('shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ul className="flex flex-col border-t border-line pb-1">
          {games.map((g) => (
            <li key={g.id}>
              <Link href={`/lists/${listId}/games/${g.id}`} className="flex items-center gap-3 px-2.5 py-2 pe-3">
                <Cover src={g.cover_url} title={g.title} className="w-[34px] shrink-0 rounded-md" />
                <GameLine game={g} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
