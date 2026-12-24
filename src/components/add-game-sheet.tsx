'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useTransition } from 'react'
import { addGameToGroup } from '@/app/actions'
import { fmtScore } from '@/lib/format'
import type { CatalogResult } from '@/lib/types'
import { CategoryPicker } from './category-picker'
import { GameResults, useGameSearch } from './game-search'
import { ScoreSlider } from './score-form'
import { Sheet } from './sheet'
import { Cover, Icon, btn, cx } from './ui'
import { useT } from '@/i18n/client'

type Options = { categories: { id: number; name: string }[]; groups: { id: string; name: string }[] }

/** Add a game from inside the chat: type its name, tap it, say how much you want to play it, send. */
export function AddGameSheet({
  listId,
  inGroup,
  onClose,
  onAdded,
}: {
  listId: string
  inGroup: ReadonlySet<number>
  onClose: () => void
  onAdded: () => void
}) {
  const t = useT()
  const [query, setQuery] = useState('')
  const { results, searching } = useGameSearch(query)
  const [pick, setPick] = useState<CatalogResult | null>(null)
  const input = useRef<HTMLInputElement>(null)

  // Opened by a tap, so the phone lets this bring up the keyboard straight away.
  useEffect(() => {
    if (!pick) input.current?.focus()
  }, [pick])

  return (
    <Sheet title={t.chat.addGame} onClose={onClose}>
      {pick ? (
        <Send key={pick.key} listId={listId} pick={pick} onBack={() => setPick(null)} onAdded={onAdded} />
      ) : (
        <div className="flex min-h-[min(52dvh,420px)] flex-col gap-3">
          <label className="sticky top-0 z-10 flex min-h-12 shrink-0 items-center gap-3 rounded-xl bg-surface px-4 shadow-[inset_0_0_0_1px_var(--color-active),0_0_0_4px_var(--color-nav)] focus-within:shadow-[inset_0_0_0_1px_var(--color-accent),0_0_0_4px_var(--color-nav)]">
            <Icon.search size={18} className="shrink-0 text-muted" />
            <span className="sr-only">{t.addGame.search}</span>
            <input
              ref={input}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.chat.typeName}
              autoComplete="off"
              autoCorrect="off"
              enterKeyHint="search"
              className="framed-field min-w-0 flex-1 bg-transparent text-base placeholder:text-faint focus:outline-none"
            />
            {searching && <span className="text-xs text-muted">{t.addGame.searching}</span>}
          </label>
          <GameResults
            results={results}
            blocked={(r) => (r.game_id !== null && inGroup.has(r.game_id) ? t.chat.inGroup : null)}
            onPick={setPick}
          />
          <Link href={`/library?list=${listId}`} className="mt-auto flex min-h-11 items-center justify-center gap-2 text-[13.5px] text-muted hover:text-ink">
            <Icon.library size={16} />
            {t.chat.fromLibrary}
          </Link>
        </div>
      )}
    </Sheet>
  )
}

function Send({ listId, pick, onBack, onAdded }: { listId: string; pick: CatalogResult; onBack: () => void; onAdded: () => void }) {
  const t = useT()
  const [before, setBefore] = useState(7)
  const [canPlay, setCanPlay] = useState(true)
  const [more, setMore] = useState(false)
  const [options, setOptions] = useState<Options | null>(null)
  const [catIds, setCatIds] = useState<number[]>([])
  const [newCats, setNewCats] = useState<string[]>([])
  const [others, setOthers] = useState<string[]>([])
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const known = pick.my_score ?? null

  useEffect(() => {
    if (!more || options) return
    const ctrl = new AbortController()
    fetch('/api/me/add-options', { cache: 'no-store', signal: ctrl.signal })
      .then(async (r) => {
        if (r.ok) setOptions((await r.json()) as Options)
      })
      .catch(() => {})
    return () => ctrl.abort()
  }, [more, options])

  function send() {
    setError(null)
    start(async () => {
      const res = await addGameToGroup({
        listId,
        gameId: pick.game_id,
        igdbId: pick.igdb_id,
        steamAppid: pick.steam_appid,
        title: pick.title,
        coverUrl: pick.cover_url,
        coverFallback: pick.cover_fallback,
        genres: pick.genres,
        releaseYear: pick.release_year,
        seal: pick.seal,
        before: known === null ? before : null,
        canPlay,
        categoryIds: catIds,
        newCategories: newCats,
        otherListIds: others,
      })
      if (res.ok) onAdded()
      else setError(res.error)
    })
  }

  const elsewhere = options?.groups.filter((g) => g.id !== listId) ?? []
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <button type="button" aria-label={t.chat.backToSearch} onClick={onBack} className="-ms-3 flex size-11 shrink-0 items-center justify-center text-muted hover:text-ink">
          <Icon.back size={20} className="rtl:-scale-x-100" />
        </button>
        <Cover src={pick.cover_url} fallback={pick.cover_fallback} title={pick.title} className="w-12 shrink-0 rounded-lg" />
        <h3 className="min-w-0 flex-1 text-base leading-5 font-semibold">
          <bdi>{pick.title}</bdi>
        </h3>
      </div>

      {known === null ? (
        <ScoreSlider id="add-before" label={t.chat.hypeQuestion} value={before} onChange={setBefore} color="hype" />
      ) : (
        <p className="rounded-2xl bg-surface p-4 text-soft">{t.chat.scoreKept(fmtScore(known))}</p>
      )}

      <div className="flex flex-col rounded-2xl bg-surface">
        <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex min-h-12 items-center justify-between gap-3 px-4 text-start text-soft">
          {t.chat.moreOptions}
          <Icon.chevronDown size={18} className={cx('text-muted transition-transform', more && 'rotate-180')} />
        </button>
        {more && (
          <div className="flex flex-col gap-4 border-t border-line px-4 py-4">
            {known === null && (
              <label className="flex min-h-8 cursor-pointer items-center gap-3">
                <input type="checkbox" className="size-5" checked={canPlay} onChange={(e) => setCanPlay(e.target.checked)} />
                {t.scoreForm.canPlay}
              </label>
            )}
            <div className="flex flex-col gap-2">
              <span className="text-[13px] text-muted">{t.libraryGame.categories}</span>
              <CategoryPicker categories={options?.categories ?? []} selected={catIds} onChange={setCatIds} newNames={newCats} onNewNames={setNewCats} />
            </div>
            {elsewhere.length > 0 && (
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-1 text-[13px] text-muted">{t.addGame.alsoAddTo}</legend>
                {elsewhere.map((g) => (
                  <label key={g.id} className="flex min-h-10 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5"
                      checked={others.includes(g.id)}
                      onChange={() => setOthers((x) => (x.includes(g.id) ? x.filter((v) => v !== g.id) : [...x, g.id]))}
                    />
                    {g.name}
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        )}
      </div>

      {error && (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      )}
      <button type="button" disabled={pending} onClick={send} className={cx(btn.primary, 'w-full')}>
        {pending ? t.chat.sending : t.chat.send}
      </button>
    </div>
  )
}
