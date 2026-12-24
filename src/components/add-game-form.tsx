'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { addGameToLibrary } from '@/app/actions'
import { clampScore, fmtScore } from '@/lib/format'
import type { CatalogResult } from '@/lib/types'
import { CategoryPicker } from './category-picker'
import { GameResults, useGameSearch } from './game-search'
import { Icon, btn, cx } from './ui'
import { useT } from '@/i18n/client'

type ListOption = { id: string; name: string; member_count: number; linked_category_ids: number[] }

export function AddGameForm({
  categories,
  lists,
  preselectList,
  ownedIds,
}: {
  categories: { id: number; name: string }[]
  lists: ListOption[]
  preselectList: string | null
  ownedIds: number[]
}) {
  const t = useT()
  const router = useRouter()
  const [query, setQuery] = useState('')
  const { results, searching, igdbOn } = useGameSearch(query)
  const [pick, setPick] = useState<CatalogResult | null>(null)
  const [before, setBefore] = useState<number>(7)
  const [canPlay, setCanPlay] = useState(true)
  const [catIds, setCatIds] = useState<number[]>([])
  const [newCats, setNewCats] = useState<string[]>([])
  const [listIds, setListIds] = useState<string[]>(preselectList ? [preselectList] : [])
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function submit() {
    if (!pick) return
    setError(null)
    start(async () => {
      const res = await addGameToLibrary({
        gameId: pick.game_id,
        igdbId: pick.igdb_id,
        steamAppid: pick.steam_appid,
        title: pick.title,
        coverUrl: pick.cover_url,
        coverFallback: pick.cover_fallback,
        genres: pick.genres,
        releaseYear: pick.release_year,
        seal: pick.seal,
        before,
        canPlay,
        categoryIds: catIds,
        newCategories: newCats,
        listIds,
      })
      if (!res.ok) setError(res.error)
      else router.push(preselectList ? `/lists/${preselectList}` : '/library')
    })
  }

  const autoLists = lists.filter((l) => l.linked_category_ids.some((id) => catIds.includes(id))).map((l) => l.id)

  return (
    <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start lg:gap-8">
      <section aria-labelledby="find-h" className="flex flex-col gap-3">
        <h2 id="find-h" className="text-base font-semibold">
          {t.addGame.find}
        </h2>
        <label className="flex min-h-12 items-center gap-3 rounded-xl bg-surface px-4 shadow-[inset_0_0_0_1px_var(--color-active)] focus-within:shadow-[inset_0_0_0_1px_var(--color-accent)] lg:min-h-10">
          <Icon.search size={18} className="text-muted" />
          <span className="sr-only">{t.addGame.search}</span>
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setPick(null)
            }}
            placeholder={t.addGame.search}
            className="framed-field min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-faint focus:outline-none"
          />
          {searching && <span className="text-xs text-muted">{t.addGame.searching}</span>}
        </label>
        <GameResults
          results={results}
          picked={pick?.key ?? null}
          blocked={(r) => (r.game_id !== null && ownedIds.includes(r.game_id) ? t.addGame.alreadyIn : null)}
          onPick={setPick}
        />
        <p className="text-xs text-muted">
          {igdbOn ? t.addGame.footIgdb : t.addGame.footNoIgdb}
        </p>
      </section>

      <section aria-labelledby="take-h" className={cx('flex flex-col gap-4', !pick && 'pointer-events-none opacity-40')} aria-disabled={!pick}>
        <h2 id="take-h" className="text-base font-semibold">
          {pick ? t.addGame.yourTakeOn(pick.title) : t.addGame.yourTake}
        </h2>
        <div className="flex flex-col rounded-2xl bg-surface">
          <div className="flex items-center gap-3 p-4">
            <span className="flex flex-1 flex-col">
              <span className="font-semibold">{t.addGame.beforeScore}</span>
              <span className="text-[12.5px] text-muted">{t.addGame.beforeHint}</span>
            </span>
            <button type="button" aria-label={t.addGame.lower} onClick={() => setBefore(clampScore(before - 0.5))} className="flex size-11 items-center justify-center rounded-full bg-active text-xl lg:size-9">
              −
            </button>
            <output aria-live="polite" className="w-12 text-center font-display text-[26px] font-bold text-hype tnum">
              {fmtScore(before)}
            </output>
            <button type="button" aria-label={t.addGame.raise} onClick={() => setBefore(clampScore(before + 0.5))} className="flex size-11 items-center justify-center rounded-full bg-active text-xl lg:size-9">
              +
            </button>
          </div>
          <div className="px-4 pb-4">
            <input
              type="range"
              min={1}
              max={10}
              step={0.5}
              value={before}
              onChange={(e) => setBefore(Number(e.target.value))}
              aria-label={t.addGame.beforeScore}
              className="h-2 w-full accent-[#f2a93b]"
            />
          </div>
          <label className="flex min-h-[52px] cursor-pointer items-center gap-3 border-t border-line px-4">
            <input type="checkbox" className="size-5" checked={canPlay} onChange={(e) => setCanPlay(e.target.checked)} />
            {t.scoreForm.canPlay}
          </label>
          <div className="flex flex-col gap-3 border-t border-line p-4">
            <span className="text-[13px] text-muted">{t.libraryGame.categories}</span>
            <CategoryPicker categories={categories} selected={catIds} onChange={setCatIds} newNames={newCats} onNewNames={setNewCats} />
          </div>
        </div>

        {lists.length > 0 && (
          <div className="flex flex-col gap-3">
            <h3 className="text-base font-semibold">{t.addGame.alsoAddTo}</h3>
            <div className="flex flex-col rounded-2xl bg-surface py-1">
              {lists.map((l, i) => {
                const auto = autoLists.includes(l.id)
                return (
                  <label key={l.id} className={cx('flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2', i > 0 && 'border-t border-line')}>
                    <input
                      type="checkbox"
                      className="size-5"
                      checked={auto || listIds.includes(l.id)}
                      disabled={auto}
                      onChange={() => setListIds((x) => (x.includes(l.id) ? x.filter((v) => v !== l.id) : [...x, l.id]))}
                    />
                    <span className="flex flex-col">
                      <span>{l.name}</span>
                      <span className="text-[12.5px] text-muted">{auto ? t.addGame.autoLinked : t.common.members(l.member_count)}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="text-[13px] text-danger">
            {error}
          </p>
        )}
        <button type="button" disabled={!pick || pending} onClick={submit} className={cx(btn.primary, 'w-full lg:w-auto lg:self-start')}>
          {pending ? t.common.adding : t.addGame.addToLibrary}
        </button>
      </section>
    </div>
  )
}
