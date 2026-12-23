import Link from 'next/link'
import type { Metadata } from 'next'
import { getLiveBoard } from '@/lib/data'
import type { Board, BoardCard } from '@/lib/types'
import { fmtScore } from '@/lib/format'
import { threadItems } from '@/lib/thread'
import { joinNames, monthYear } from '@/i18n/format'
import { getT, type T } from '@/i18n/server'
import { Avatar, Cover, Icon, SectionHeading, btn, card, cx } from '@/components/ui'
import { MarkPlayedButton } from '@/components/list-actions'
import { ListIcon } from '@/components/list-icon'
import { PlayedSwitch } from '@/components/played-switch'
import { GroupChat } from '@/components/group-chat'
import { LiveGroup, MarkListSeen } from '@/components/live'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT()).meta.upNext }
}

/** A group: the chat of suggested games (opens first) and the scoreboard. */
export default async function GroupPage({
  params,
  searchParams,
}: {
  params: Promise<{ listId: string }>
  searchParams: Promise<{ tab?: string }>
}) {
  const { listId } = await params
  const { tab } = await searchParams
  const [{ board, pulse }, t] = await Promise.all([getLiveBoard(listId), getT()])
  // "played" is the old address of the Played together tab, which now sits on the scoreboard.
  const scores = tab === 'scores' || tab === 'played'
  const id = board.list.id

  return (
    <main
      className={cx(
        'mx-auto flex w-full max-w-[920px] flex-col lg:px-10',
        // The chat fills the screen between the top and the bottom menu, and scrolls inside.
        scores ? 'pb-10' : '-mb-3 h-[calc(100dvh-69px-max(16px,env(safe-area-inset-bottom)))] lg:mb-0 lg:h-dvh lg:pb-5',
      )}
    >
      <LiveGroup listId={id} pulse={pulse} />
      {!scores && <MarkListSeen listId={id} pulse={pulse} />}

      <header className="flex shrink-0 items-center gap-2 px-2 pt-2 lg:gap-3 lg:px-0 lg:pt-6">
        <Link href="/lists" aria-label={t.chat.back} className="flex size-11 shrink-0 items-center justify-center text-soft lg:hidden">
          <Icon.back size={22} className="rtl:-scale-x-100" />
        </Link>
        <ListIcon id={id} name={board.list.name} version={board.list.image_version} size={40} />
        <div className="flex min-w-0 flex-1 flex-col ps-1">
          <h1 className="truncate font-display text-xl leading-6 font-bold tracking-tight lg:text-[26px] lg:leading-8">{board.list.name}</h1>
          <p className="truncate text-[12.5px] text-muted">
            {board.members.map((m) => (m.is_me ? t.common.you : m.name)).join(t.locale === 'ar' ? '، ' : ', ')}
          </p>
        </div>
        <Link href={`/lists/${id}/settings`} aria-label={t.board.settingsAria} className="flex size-11 shrink-0 items-center justify-center rounded-xl text-soft hover:text-ink">
          <Icon.sliders size={20} />
        </Link>
      </header>

      <div className="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-2 lg:px-0">
        <div role="tablist" aria-label={t.board.tabsAria} className="grid grid-cols-2 gap-1 rounded-xl bg-surface p-1">
          <TabLink href={`/lists/${id}`} active={!scores}>
            {t.chat.tab}
          </TabLink>
          <TabLink href={`/lists/${id}?tab=scores`} active={scores}>
            {t.chat.tabScores}
          </TabLink>
        </div>
        {!scores && board.ranked[0] && <NextUpBar lead={board.ranked[0]} listId={id} t={t} />}
      </div>

      {scores ? (
        <Scoreboard board={board} openPlayed={tab === 'played'} t={t} />
      ) : (
        <>
          <GroupChat key={id} listId={id} items={threadItems(board)} now={Date.now()} canInvite={board.members.length < 2} />
          <div className="shrink-0 px-4 pt-1 lg:px-0">
            <Link
              href={`/library?list=${id}`}
              className="flex min-h-12 items-center justify-between gap-3 rounded-full border border-line-strong bg-surface ps-5 pe-1.5 text-[15px] text-muted hover:text-ink"
            >
              {t.chat.addGame}
              <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-accent text-ground">
                <Icon.plus size={20} />
              </span>
            </Link>
          </div>
        </>
      )}
    </main>
  )
}

function TabLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      role="tab"
      aria-selected={active}
      replace
      scroll={false}
      className={cx(
        'flex min-h-10 items-center justify-center rounded-[9px] px-1 text-sm lg:min-h-9',
        active ? 'bg-active font-semibold text-ink' : 'text-muted hover:text-ink',
      )}
    >
      {children}
    </Link>
  )
}

/** The decision, one look away: the top game, above the chat. Opens the scoreboard. */
function NextUpBar({ lead, listId, t }: { lead: BoardCard; listId: string; t: T }) {
  return (
    <Link
      href={`/lists/${listId}?tab=scores`}
      replace
      aria-label={t.chat.openScores(lead.title, fmtScore(lead.group_score))}
      className="flex min-h-11 items-center gap-2.5 rounded-xl bg-accent-tint px-3.5 text-[13.5px]"
    >
      <span className="shrink-0 font-semibold text-accent">{t.chat.nextUp}</span>
      <span className="min-w-0 flex-1 truncate font-medium">
        <bdi>{lead.title}</bdi>
      </span>
      <span className="shrink-0 font-display text-base font-bold text-accent tnum">{fmtScore(lead.group_score)}</span>
    </Link>
  )
}

function Scoreboard({ board, openPlayed, t }: { board: Board; openPlayed: boolean; t: T }) {
  const listId = board.list.id
  // With the "Played games" switch on, played games are ranked together with the rest.
  const ranking = board.list.include_played ? board.ranked_all : board.ranked
  const [lead, ...rest] = ranking
  return (
    <div className="flex flex-col gap-5 px-4 pt-2 lg:px-0">
      {board.needs_score.length > 0 && (
        <Link href="/score" className="flex min-h-11 items-center gap-2.5 rounded-xl bg-surface px-3.5 text-[13.5px] text-soft hover:text-ink">
          <Icon.star size={16} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1">{t.chat.scoresNeedYou(board.needs_score.length)}</span>
          <Icon.chevronRight size={16} className="shrink-0 text-muted rtl:-scale-x-100" />
        </Link>
      )}

      {board.played.length > 0 && (
        <div className="self-start">
          <PlayedSwitch listId={listId} on={board.list.include_played} count={board.ranked_all.length - board.ranked.length} />
        </div>
      )}

      {lead ? (
        <FeaturedCard card={lead} listId={listId} t={t} />
      ) : (
        <section className={cx(card, 'flex flex-col gap-2 p-6')}>
          <h2 className="text-base font-semibold">{t.board.nothingRankedTitle}</h2>
          <p className="text-muted">{t.board.nothingRankedBody(board.list.needed, board.list.member_count, board.needs_score.length > 0)}</p>
        </section>
      )}

      {rest.length > 0 && (
        <RankedTable cards={rest} listId={listId} memberCount={board.list.member_count} withPlayed={board.list.include_played} t={t} />
      )}

      <div className="flex flex-col">
        {board.waiting.length > 0 && (
          <Fold
            id="wait-h"
            title={t.board.waitingTitle}
            count={board.waiting.length}
            note={t.board.waitingNote(board.list.needed, board.list.member_count)}
            open={!lead}
          >
            <div className={cx(card, 'flex flex-col py-1')}>
              {board.waiting.map((g, i) => (
                <Link key={g.id} href={`/lists/${listId}/games/${g.id}`} className={cx('flex items-center gap-3 px-4 py-3', i > 0 && 'border-t border-line')}>
                  <Cover src={g.cover_url} title={g.title} className="w-[36px] shrink-0 rounded-md" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-semibold"><bdi>{g.title}</bdi></span>
                    <span className="text-[12.5px] text-muted">{t.board.needsMore(g.scored_count, g.member_count, g.needed - g.scored_count)}</span>
                  </span>
                  <span className="font-display text-lg font-semibold text-muted tnum">{fmtScore(g.group_score)}</span>
                </Link>
              ))}
            </div>
          </Fold>
        )}

        {board.blocked.length > 0 && (
          <Fold id="blocked-h" title={t.board.blockedTitle} count={board.blocked.length} note={t.board.blockedNote}>
            <div className={cx(card, 'flex flex-col py-1')}>
              {board.blocked.map((g, i) => (
                <Link key={g.id} href={`/lists/${listId}/games/${g.id}`} className={cx('flex items-center gap-3 px-4 py-3', i > 0 && 'border-t border-line')}>
                  <Cover src={g.cover_url} title={g.title} className="w-[36px] shrink-0 rounded-md" />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-semibold"><bdi>{g.title}</bdi></span>
                    <span className="text-[12.5px] text-muted">{t.board.cant(joinNames(t.locale, g.cant_play))}</span>
                  </span>
                </Link>
              ))}
            </div>
          </Fold>
        )}

        {board.played.length > 0 && (
          <Fold id="played-h" title={t.board.playedTogether} count={board.played.length} note={t.board.favNote} open={openPlayed}>
            <div className="grid gap-3 sm:grid-cols-2">
              {board.played.map((g, i) => (
                <Link key={g.id} href={`/lists/${listId}/games/${g.id}`} className={cx(card, 'flex gap-4 p-4 hover:bg-raised')}>
                  <Cover src={g.cover_url} title={g.title} className="w-[60px] shrink-0 rounded-lg" />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="text-[12.5px] text-muted">
                      #{i + 1} · {monthYear(t.locale, g.played_at)}
                    </span>
                    <span className="truncate font-semibold"><bdi>{g.title}</bdi></span>
                    <span className="mt-auto flex items-baseline gap-2">
                      <span className="font-display text-2xl leading-7 font-bold tnum">{fmtScore(g.group_score)}</span>
                      {!g.me_scored && <span className="text-[12.5px] text-muted">{t.board.scoreToSeeIt}</span>}
                    </span>
                  </span>
                </Link>
              ))}
            </div>
          </Fold>
        )}
      </div>
    </div>
  )
}

/** A section that stays closed until tapped, so the ranking is all you see at first. */
function Fold({ id, title, count, note, open = false, children }: { id: string; title: string; count: number; note: string; open?: boolean; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="border-t border-line">
      <details className="group" open={open}>
        <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-3 py-2 [&::-webkit-details-marker]:hidden">
          <SectionHeading id={id} title={<>{title} <span className="font-normal text-muted">· {count}</span></>} note={note} />
          <Icon.chevronDown size={18} className="shrink-0 text-muted transition-transform group-open:rotate-180" />
        </summary>
        <div className="pt-1 pb-4">{children}</div>
      </details>
    </section>
  )
}

function FeaturedCard({ card: g, listId, t }: { card: BoardCard; listId: string; t: T }) {
  const played = g.status === 'played'
  const label = played ? t.board.rankedPlayed(monthYear(t.locale, g.played_at)) : t.board.nextUp
  return (
    <section aria-label={t.board.nextUpAria} className={cx(card, 'relative flex flex-col gap-4 overflow-hidden p-4 sm:flex-row sm:gap-6 sm:p-6', played && playedStripe)}>
      <div className="flex gap-4 sm:contents">
        <Link href={`/lists/${listId}/games/${g.id}`} className="shrink-0">
          <Cover src={g.cover_url} title={g.title} alt={t.common.coverAlt(g.title)} className="w-[108px] rounded-lg sm:w-[168px] sm:rounded-[10px]" />
        </Link>
        <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1 sm:hidden">
          <span className="text-xs text-muted">{label}</span>
          <h2 className="font-display text-[22px] leading-7 font-bold tracking-tight"><bdi>{g.title}</bdi></h2>
          <span className="mt-2 flex items-baseline gap-2">
            <span className="font-display text-[40px] leading-10 font-bold text-accent tnum">{fmtScore(g.group_score)}</span>
            <span className="text-[13px] text-muted">{t.board.groupScore}</span>
          </span>
          <span className="mt-1 text-[13px] text-muted">{scoreMix(g, t)}</span>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="hidden flex-col gap-1 sm:flex">
          <span className="text-[13px] text-muted">
            {label}
            {g.genres.length ? ` · ${g.genres.slice(0, 2).join(', ')}` : ''}
          </span>
          <h2 className="font-display text-[30px] leading-9 font-bold tracking-tight"><bdi>{g.title}</bdi></h2>
          <span className="mt-2 flex flex-wrap items-baseline gap-3">
            <span className="font-display text-[40px] leading-10 font-bold text-accent tnum">{fmtScore(g.group_score)}</span>
            <span className="text-sm text-muted">
              {t.board.groupScore} · {scoreMix(g, t)}
            </span>
          </span>
        </div>
        {g.scores && (
          <div className="grid grid-cols-4 gap-y-3 border-t border-line pt-3 sm:grid-cols-[repeat(auto-fill,minmax(132px,1fr))] sm:pt-4">
            {g.scores.map((s) => (
              <div key={s.user_id} className="flex flex-col items-center gap-1 sm:flex-row sm:items-center sm:gap-2.5">
                <Avatar name={s.name} hue={s.hue} url={s.avatar_url} size={28} />
                <span className="flex flex-col items-center sm:items-start">
                  <span className="hidden text-[12.5px] text-muted sm:block">{s.is_me ? t.common.you : s.name}</span>
                  <span className="flex items-baseline gap-1.5">
                    <span className="font-display text-base font-semibold tnum">{fmtScore(s.personal)}</span>
                    {s.tag && (
                      <span className={cx('text-xs', s.tag === 'played' ? 'text-accent' : 'text-hype')}>
                        {s.tag === 'played' ? t.tags.playedLower : t.tags.hypeLower}
                      </span>
                    )}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-2 sm:mt-auto sm:flex-row">
          {played ? (
            <span className="flex min-h-11 items-center gap-2 self-start rounded-xl bg-accent-tint px-4 font-semibold text-accent lg:min-h-10">
              <Icon.check size={18} />
              {t.board.playedTogether}
            </span>
          ) : (
            <MarkPlayedButton listId={listId} gameId={g.id} className="w-full sm:w-auto" />
          )}
          <span className="hidden sm:block">
            <Link href={`/lists/${listId}/games/${g.id}`} className={btn.secondary}>
              {t.board.openGame}
            </Link>
          </span>
        </div>
      </div>
    </section>
  )
}

function scoreMix(g: BoardCard, t: T) {
  const parts = []
  if (g.played_count) parts.push(t.common.playedCount(g.played_count))
  if (g.hype_count) parts.push(t.common.hypeCount(g.hype_count))
  return `${t.common.scoredOf(g.scored_count, g.member_count)}${parts.length ? ` · ${parts.join(t.locale === 'ar' ? '، ' : ', ')}` : ''}`
}

/** Left edge mark for games the group already played, when they are ranked with the rest. */
const playedStripe = 'before:absolute before:inset-y-0 before:start-0 before:w-[3px] before:bg-accent'

function PlayedTag({ t }: { t: T }) {
  return <span className="shrink-0 rounded-full bg-accent-tint px-2 py-0.5 text-[11px] font-semibold tracking-wide text-accent uppercase">{t.tags.played}</span>
}

function RankedTable({
  cards,
  listId,
  memberCount,
  withPlayed = false,
  t,
}: {
  cards: BoardCard[]
  listId: string
  memberCount: number
  withPlayed?: boolean
  t: T
}) {
  const people = cards[0]?.scores ?? []
  const showPeople = memberCount <= 5
  const cols = `48px minmax(0,1fr) ${showPeople ? `repeat(${people.length}, 72px) ` : ''}88px`
  return (
    <section aria-labelledby="after-h" className="flex flex-col gap-3 lg:gap-0 lg:rounded-2xl lg:bg-surface">
      <div className="flex items-center justify-between lg:px-6 lg:pt-4 lg:pb-2">
        <h2 id="after-h" className="text-base leading-6 font-semibold">
          {t.board.afterThat}
        </h2>
        <span className="hidden gap-4 text-[12.5px] text-muted lg:flex">
          {withPlayed && (
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-[3px] rounded-full bg-accent" />
              {t.board.legendPlayedTogether}
            </span>
          )}
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-ink" />
            {t.board.legendPlayed}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-hype" />
            {t.board.legendHype}
          </span>
        </span>
      </div>

      {/* Phone: one row per game */}
      <div className={cx(card, 'flex flex-col py-1 lg:hidden')}>
        {cards.map((g, i) => (
          <Link
            key={g.id}
            href={`/lists/${listId}/games/${g.id}`}
            className={cx('relative flex items-center gap-3 px-4 py-3', i > 0 && 'border-t border-line', g.status === 'played' && playedStripe)}
          >
            <span className="w-4 shrink-0 text-[13px] text-muted tnum">{g.rank}</span>
            <Cover src={g.cover_url} title={g.title} className="w-[42px] shrink-0 rounded-md" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-semibold"><bdi>{g.title}</bdi></span>
                {g.status === 'played' && <PlayedTag t={t} />}
              </span>
              <span className="truncate text-[12.5px] text-muted">{scoreMix(g, t)}</span>
            </span>
            <span className="font-display text-xl font-semibold tnum">{fmtScore(g.group_score)}</span>
          </Link>
        ))}
      </div>

      {/* PC: a table with everyone's score */}
      <div role="table" aria-label={t.board.rankedGames} className="hidden overflow-x-auto lg:block">
        <div className="min-w-[560px]">
          <div role="row" className="grid items-center text-[12.5px] text-muted" style={{ gridTemplateColumns: cols }}>
            <span role="columnheader" className="py-2 ps-6">
              #
            </span>
            <span role="columnheader" className="px-3 py-2">
              {t.board.colGame}
            </span>
            {showPeople &&
              people.map((p) => (
                <span role="columnheader" key={p.user_id} className="truncate px-3 py-2 text-end">
                  {p.is_me ? t.common.you : p.name}
                </span>
              ))}
            <span role="columnheader" className="py-2 ps-3 pe-6 text-end">
              {t.board.colGroup}
            </span>
          </div>
          {cards.map((g) => (
            <div
              key={g.id}
              role="row"
              className={cx('relative grid items-center border-t border-line', g.status === 'played' && playedStripe)}
              style={{ gridTemplateColumns: cols }}
            >
              <span role="cell" className="py-3 ps-6 text-muted tnum">
                {g.rank}
              </span>
              <span role="cell" className="min-w-0 px-3 py-3">
                <Link href={`/lists/${listId}/games/${g.id}`} className="flex items-center gap-3 hover:text-ink">
                  <Cover src={g.cover_url} title={g.title} className="w-9 shrink-0 rounded-[5px]" />
                  <span className="flex min-w-0 flex-col">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-semibold"><bdi>{g.title}</bdi></span>
                      {g.status === 'played' && <PlayedTag t={t} />}
                    </span>
                    <span className="text-[12.5px] text-muted">
                      {g.status === 'played' ? t.board.playedOn(monthYear(t.locale, g.played_at)) : ''}
                      {t.common.scoredOf(g.scored_count, g.member_count)}
                    </span>
                  </span>
                </Link>
              </span>
              {showPeople &&
                (g.scores ?? []).map((s) => (
                  <span
                    role="cell"
                    key={s.user_id}
                    className={cx('px-3 py-3 text-end tnum', s.tag === 'hype' ? 'text-hype' : s.tag ? 'text-ink' : 'text-[#6f7480]')}
                  >
                    {fmtScore(s.personal)}
                  </span>
                ))}
              <span role="cell" className="py-3 ps-3 pe-6 text-end font-display text-xl font-semibold tnum">
                {fmtScore(g.group_score)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
