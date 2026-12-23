'use client'

import { useEffect, useState } from 'react'
import type { ThreadGame } from '@/lib/thread'
import { ScoreForm } from './score-form'
import { Sheet } from './sheet'
import { btn } from './ui'
import { useT } from '@/i18n/client'

type Mine = { before: number | null; after: number | null; canPlay: boolean }

/** Score a game without leaving the chat. */
export function ScoreSheet({ listId, game, onClose, onSaved }: { listId: string; game: ThreadGame; onClose: () => void; onSaved: () => void }) {
  const t = useT()
  const [mine, setMine] = useState<Mine | null>(null)
  const [failed, setFailed] = useState(false)
  const [round, setRound] = useState(0)

  // What you already said about this game elsewhere (you may have marked it as one you can't play).
  useEffect(() => {
    const ctrl = new AbortController()
    setFailed(false)
    fetch(`/api/lists/${listId}/games/${game.id}`, { cache: 'no-store', signal: ctrl.signal })
      .then(async (r) => (r.ok ? setMine((await r.json()) as Mine) : setFailed(true)))
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true)
      })
    return () => ctrl.abort()
  }, [listId, game.id, round])

  return (
    <Sheet title={<bdi>{game.title}</bdi>} onClose={onClose}>
      {mine ? (
        <ScoreForm gameId={game.id} initial={mine} saveLabel={t.game.saveAndShow} onSaved={onSaved} />
      ) : failed ? (
        <div className="flex flex-col items-start gap-3 py-6">
          <p role="alert" className="text-danger">{t.common.somethingWrong}</p>
          <button type="button" className={btn.secondary} onClick={() => setRound((n) => n + 1)}>
            {t.chat.tryAgain}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-4" aria-busy="true">
          <div className="h-[76px] rounded-2xl bg-surface" />
          <div className="h-[132px] rounded-2xl bg-surface" />
          <div className="h-14 rounded-2xl bg-surface" />
        </div>
      )}
    </Sheet>
  )
}
