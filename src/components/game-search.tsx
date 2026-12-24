'use client'

import { useEffect, useRef, useState } from 'react'
import type { CatalogResult } from '@/lib/types'
import { Cover, Icon, cx } from './ui'
import { useT } from '@/i18n/client'

/** Searches as you type. "manual" is the typed name itself, offered when no result has it. */
export function useGameSearch(query: string) {
  const [results, setResults] = useState<CatalogResult[]>([])
  const [searching, setSearching] = useState(false)
  const [igdbOn, setIgdbOn] = useState(true)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inflight = useRef<AbortController | null>(null)

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    const q = query.trim()
    if (q.length < 2) {
      inflight.current?.abort()
      setResults([])
      setSearching(false)
      return
    }
    timer.current = setTimeout(async () => {
      // Only the newest search may show its results; a slow older answer is dropped.
      inflight.current?.abort()
      const ctrl = new AbortController()
      inflight.current = ctrl
      setSearching(true)
      try {
        const res = await fetch(`/api/games/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        const body = (await res.json()) as { results: CatalogResult[]; igdb: boolean }
        if (ctrl.signal.aborted) return
        setResults(body.results ?? [])
        setIgdbOn(body.igdb !== false)
      } catch {
        if (!ctrl.signal.aborted) setResults([])
      } finally {
        if (inflight.current === ctrl) setSearching(false)
      }
    }, 220)
  }, [query])

  const typed = query.trim()
  const manual: CatalogResult | null =
    typed.length >= 2 && !results.some((r) => r.title.toLowerCase() === typed.toLowerCase())
      ? {
          key: 'manual',
          igdb_id: null,
          steam_appid: null,
          game_id: null,
          title: typed,
          cover_url: null,
          cover_fallback: null,
          genres: [],
          release_year: null,
          players: 0,
          source: 'upnext',
          seal: null,
        }
      : null

  return { results: manual ? [...results, manual] : results, searching, igdbOn }
}

/** The search results. `blocked` returns why a game can't be picked, or null. */
export function GameResults({
  results,
  picked = null,
  blocked,
  onPick,
  className,
}: {
  results: CatalogResult[]
  picked?: string | null
  blocked: (r: CatalogResult) => string | null
  onPick: (r: CatalogResult) => void
  className?: string
}) {
  const t = useT()
  if (results.length === 0) return null
  return (
    <ul className={cx('flex flex-col rounded-2xl bg-surface py-1', className)} aria-label={t.addGame.results}>
      {results.map((r, i) => {
        const why = blocked(r)
        const on = picked === r.key
        const about = [
          r.players > 0 ? t.addGame.players(r.players) : null,
          r.release_year,
          r.genres.slice(0, 2).join(', '),
          r.source === 'steam' && !r.genres.length ? t.addGame.onSteam : null,
        ]
          .filter(Boolean)
          .join(' · ')
        return (
          <li key={r.key} className={cx(i > 0 && 'border-t border-line')}>
            <button
              type="button"
              aria-pressed={on}
              disabled={!!why}
              onClick={() => onPick(r)}
              className={cx('flex w-full items-center gap-3 px-4 py-3 text-start active:bg-raised', on && 'bg-accent-tint/60', why && 'opacity-60')}
            >
              {r.key === 'manual' ? (
                <span className="flex aspect-[3/4] w-[42px] shrink-0 items-center justify-center rounded-md border border-dashed border-line-strong text-muted">
                  <Icon.plus size={18} />
                </span>
              ) : (
                <Cover src={r.cover_url} fallback={r.cover_fallback} title={r.title} className="w-[42px] shrink-0 rounded-md" />
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold">{r.key === 'manual' ? t.addGame.addByName(r.title) : <bdi>{r.title}</bdi>}</span>
                <span className="truncate text-[12.5px] text-muted">{why ?? (r.key === 'manual' ? t.addGame.notListed : about || t.addGame.game)}</span>
              </span>
              {on && <Icon.check size={20} className="shrink-0 text-accent" />}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
