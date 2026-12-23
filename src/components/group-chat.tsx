'use client'

import Link from 'next/link'
import { useEffect, useLayoutEffect, useMemo, useOptimistic, useRef, useState, useSyncExternalStore, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { deleteMessage, sendMessage } from '@/app/actions'
import { fmtScore } from '@/lib/format'
import { dayKey, isNewRow, linkParts, threadRows, type ThreadAuthor, type ThreadGame, type ThreadItem, type ThreadRow } from '@/lib/thread'
import { joinNames } from '@/i18n/format'
import { intlLocale } from '@/i18n/config'
import { useT } from '@/i18n/client'
import { AddGameSheet } from './add-game-sheet'
import { ScoreSheet } from './score-sheet'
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

type Props = {
  listId: string
  items: ThreadItem[]
  now: number
  canInvite: boolean
  me: ThreadAuthor
  /** How many text messages are loaded, and whether older ones exist. */
  loaded: number
  hasMore: boolean
}

type TextItem = Extract<ThreadItem, { kind: 'text' }>
const isPending = (key: string) => key.startsWith('pending')

/**
 * The group as a chat: every game added is a message, next to what people write. Adding a
 * game, scoring one and writing all happen here, without leaving the chat.
 */
export function GroupChat({ listId, items: saved, now, canInvite, me, loaded, hasMore }: Props) {
  const t = useT()
  const router = useRouter()
  const timeZone = useTimeZone()

  // A message you send shows right away, and is replaced by the saved one when it arrives.
  const [items, addPending] = useOptimistic(saved, (now: ThreadItem[], body: string): ThreadItem[] => [
    ...now,
    { kind: 'text', key: `pending${now.length}`, at: new Date().toISOString(), by: me, id: 0, body, is_new: false, can_delete: false } satisfies TextItem,
  ])
  const [, startSend] = useTransition()
  const [failed, setFailed] = useState<{ body: string; error: string } | null>(null)
  const [sheet, setSheet] = useState<{ kind: 'add' } | { kind: 'score'; game: ThreadGame } | null>(null)
  const [justScored, setJustScored] = useState<number | null>(null)
  const [loadingOlder, startOlder] = useTransition()
  const inGroup = useMemo(() => new Set(saved.flatMap((i) => (i.kind === 'game' ? [i.game.id] : []))), [saved])

  const rows = useMemo(() => threadRows(items), [items])

  // The "New" line stays where it was when you opened the chat, although the server stops
  // calling those games new as soon as you've seen them.
  const firstNew = rows.find(isNewRow)?.key ?? null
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

  const toEnd = () => requestAnimationFrame(() => box.current?.scrollTo({ top: 0 }))

  function send(body: string) {
    setFailed(null)
    startSend(async () => {
      addPending(body)
      toEnd()
      const res = await sendMessage(listId, body).catch(() => ({ ok: false as const, error: t.common.somethingWrong }))
      if (!res.ok) setFailed({ body, error: res.error })
    })
  }

  function showEarlier() {
    if (from > 0) setTop(rows[Math.max(0, from - PAGE)].key)
    if (from <= PAGE && hasMore) {
      startOlder(() => router.replace(`/lists/${listId}?m=${loaded + 200}`, { scroll: false }))
    }
  }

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
    <>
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
            <button type="button" className={btn.primary} onClick={() => setSheet({ kind: 'add' })}>
              <Icon.plus size={18} />
              {t.chat.addGame}
            </button>
            {canInvite && (
              <Link href={`/lists/${listId}/settings#invite`} className={btn.secondary}>
                <Icon.userPlus size={18} />
                {t.board.inviteFriends}
              </Link>
            )}
          </div>
        ) : (
          <ol className="flex flex-col px-4 pt-2 pb-3 lg:px-0">
            {(from > 0 || hasMore) && (
              <li className="flex justify-center py-2">
                <button type="button" className={cx(btn.ghost, 'text-[13px]')} disabled={loadingOlder} onClick={showEarlier}>
                  {loadingOlder ? t.common.oneMoment : t.chat.earlier}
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
                  <Row
                    row={r}
                    listId={listId}
                    time={clock(r.at)}
                    afterLabel={!!label || r.key === line}
                    justScored={justScored}
                    onScore={(game) => setSheet({ kind: 'score', game })}
                  />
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
    <Composer onAdd={() => setSheet({ kind: 'add' })} onSend={send} failed={failed} />
    {sheet?.kind === 'add' && (
      <AddGameSheet
        listId={listId}
        inGroup={inGroup}
        onClose={() => setSheet(null)}
        onAdded={() => {
          setSheet(null)
          toEnd()
        }}
      />
    )}
    {sheet?.kind === 'score' && (
      <ScoreSheet
        key={sheet.game.id}
        listId={listId}
        game={sheet.game}
        onClose={() => setSheet(null)}
        onSaved={() => {
          setJustScored(sheet.game.id)
          setSheet(null)
        }}
      />
    )}
    </>
  )
}

/** The bar at the bottom: add a game, or write something. */
function Composer({ onAdd, onSend, failed }: { onAdd: () => void; onSend: (body: string) => void; failed: { body: string; error: string } | null }) {
  const t = useT()
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)

  // A message that didn't go through comes back into the box, unless you're already writing another.
  const [seen, setSeen] = useState(failed)
  if (failed !== seen) {
    setSeen(failed)
    if (failed && !text) setText(failed.body)
  }

  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [text])

  const ready = text.trim().length > 0
  function submit() {
    if (!ready) return
    onSend(text)
    setText('')
  }

  return (
    <form
      className="flex shrink-0 flex-col gap-1.5 px-3 pt-1 lg:px-0"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {failed && (
        <p role="alert" className="px-2 text-[13px] text-danger">
          {failed.error}
        </p>
      )}
      <div className="flex items-end gap-2">
        <button
          type="button"
          onClick={onAdd}
          aria-label={t.chat.addGame}
          className={cx('flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-full bg-accent font-semibold text-ground transition active:scale-[0.96] hover:bg-accent-hover', ready ? 'w-12' : 'ps-3.5 pe-4.5')}
        >
          <Icon.plus size={20} />
          {!ready && t.chat.gameButton}
        </button>
        <div className="flex min-w-0 flex-1 items-end rounded-3xl border border-line-strong bg-surface focus-within:border-accent">
          <label className="sr-only" htmlFor="chat-text">
            {t.chat.write}
          </label>
          <textarea
            ref={field}
            id="chat-text"
            rows={1}
            value={text}
            maxLength={500}
            // Follows what you type; while empty, the app's own direction.
            dir={text ? 'auto' : undefined}
            placeholder={t.chat.write}
            enterKeyHint="send"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            className="framed-field max-h-[118px] min-h-[46px] min-w-0 flex-1 resize-none bg-transparent px-4 py-[11px] text-base leading-6 placeholder:text-start placeholder:text-faint focus:outline-none"
          />
          {ready && (
            <button
              type="submit"
              aria-label={t.chat.send}
              // Keeps the keyboard open for the next message.
              onPointerDown={(e) => e.preventDefault()}
              className="m-[5px] flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-ground transition active:scale-[0.92]"
            >
              <Icon.send size={18} className="rtl:-scale-x-100" />
            </button>
          )}
        </div>
      </div>
    </form>
  )
}

type GameProps = { listId: string; justScored: number | null; onScore: (game: ThreadGame) => void }

function Row({ row, time, afterLabel, ...game }: { row: ThreadRow; time: string; afterLabel: boolean } & GameProps) {
  const t = useT()
  if (row.kind === 'played') {
    return (
      <Link
        href={`/lists/${game.listId}/games/${row.id}`}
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
        {row.kind === 'text' ? (
          <TextMessage row={row} mine={mine} />
        ) : (
          <div className="w-[calc(100%-36px)] max-w-[380px] min-w-0">
            {row.kind === 'game' ? <GameMessage game={row.game} mine={mine} {...game} /> : <PackMessage games={row.games} mine={mine} {...game} />}
          </div>
        )}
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

/** Tapping the game opens it; tapping Score scores it right here. */
function GameMessage({ game, mine, ...rest }: { game: ThreadGame; mine: boolean } & GameProps) {
  return (
    <div className={cx(bubble(mine), 'p-2.5 pe-3')}>
      <GameLine game={game} cover="w-[46px] rounded-lg" {...rest} />
    </div>
  )
}

function GameLine({ game: g, cover, listId, justScored, onScore }: { game: ThreadGame; cover: string } & GameProps) {
  const t = useT()
  const scored = t.common.scoredOf(g.scored_count, g.member_count)
  const note = !g.me_scored
    ? scored
    : g.section === 'blocked'
      ? t.board.cant(joinNames(t.locale, g.cant_play))
      : `${t.chat.youGave(fmtScore(g.mine))} · ${scored}`
  return (
    <div className="flex items-center gap-3">
      <Link href={`/lists/${listId}/games/${g.id}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Cover src={g.cover_url} title={g.title} className={cx('shrink-0', cover)} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="line-clamp-2 leading-5 font-semibold">
            <bdi>{g.title}</bdi>
          </span>
          <span className="truncate text-[12.5px] text-muted">{note}</span>
        </span>
        {g.me_scored && (
          <span
            className={cx(
              'shrink-0 font-display text-xl font-bold tnum',
              g.section === 'ranked' || g.section === 'played' ? 'text-accent' : 'text-muted',
              justScored === g.id && 'pop-in',
            )}
          >
            {fmtScore(g.group_score)}
          </span>
        )}
      </Link>
      {!g.me_scored && (
        <button type="button" onClick={() => onScore(g)} aria-label={t.chat.scoreGame(g.title)} className={cx(btn.score, 'shrink-0')}>
          {t.chat.score}
        </button>
      )}
    </div>
  )
}

/** A whole category or library added at once: one message that opens on tap. */
function PackMessage({ games, mine, ...rest }: { games: ThreadGame[]; mine: boolean } & GameProps) {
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
            <li key={g.id} className="px-2.5 py-2 pe-3">
              <GameLine game={g} cover="w-[34px] rounded-md" {...rest} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Something a member wrote. Tap one you may delete to get the Delete button. */
function TextMessage({ row, mine }: { row: Extract<ThreadRow, { kind: 'text' }>; mine: boolean }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const parts = useMemo(() => linkParts(row.body), [row.body])
  return (
    <div className={cx('flex max-w-[calc(100%-52px)] min-w-0 flex-col gap-1', mine && 'items-end')}>
      <div
        className={cx(bubble(mine), 'max-w-full px-3.5 py-2 transition-opacity', (isPending(row.key) || pending) && 'opacity-60')}
        onClick={(e) => {
          if (row.can_delete && !(e.target as HTMLElement).closest('a') && !window.getSelection()?.toString()) setOpen(!open)
        }}
      >
        <p dir="auto" className="text-[15px] leading-[21px] whitespace-pre-wrap [overflow-wrap:anywhere]">
          {parts.map((p, i) =>
            p.href ? (
              <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline underline-offset-2">
                {p.text}
              </a>
            ) : (
              p.text
            ),
          )}
        </p>
      </div>
      {row.can_delete && (
        <button
          type="button"
          disabled={pending}
          // Reachable by keyboard and screen readers even before the message is tapped.
          className={cx('min-h-9 rounded-full px-3 text-[13px] text-danger active:bg-surface', !open && 'sr-only focus:not-sr-only')}
          onClick={() =>
            start(async () => {
              const res = await deleteMessage(row.id)
              if (!res.ok) setError(res.error)
            })
          }
        >
          {pending ? t.common.oneMoment : t.chat.deleteMessage}
        </button>
      )}
      {error && (
        <p role="alert" className="px-1 text-[12.5px] text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
