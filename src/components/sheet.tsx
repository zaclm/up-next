'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { Icon } from './ui'
import { useT } from '@/i18n/client'

/**
 * A panel that slides up from the bottom on a phone and sits in the middle on a PC. It is the
 * browser's own dialog, so Esc and the Android back button close it, and the page behind
 * can't be reached while it's open. It stays above the phone's keyboard (see keyboard.tsx).
 */
export function Sheet({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const leaving = useRef(false)
  useEffect(() => {
    const d = ref.current
    leaving.current = false
    if (d && !d.open) d.showModal()
    return () => {
      leaving.current = true
      d?.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby="sheet-h"
      // However the browser closed it (Esc, the Android back button), the app has to know, or
      // it couldn't be opened again. Not when we're the ones taking it away.
      onClose={() => {
        if (!leaving.current) onClose()
      }}
      onClick={(e) => {
        // The dialog itself is only hit outside its content: on the dimmed page.
        if (e.target === e.currentTarget) onClose()
      }}
      className="sheet w-full overflow-hidden rounded-t-3xl bg-nav p-0 text-ink backdrop:bg-[rgba(5,6,8,0.6)] lg:w-[460px] lg:rounded-2xl"
    >
      <div className="flex max-h-[inherit] flex-col">
        <header className="flex shrink-0 items-center gap-2 ps-5 pe-2 pt-2 lg:pt-3">
          <h2 id="sheet-h" className="min-w-0 flex-1 truncate font-display text-lg leading-6 font-bold">
            {title}
          </h2>
          <button type="button" aria-label={t.common.close} onClick={onClose} className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:text-ink active:bg-active">
            <Icon.close size={20} />
          </button>
        </header>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain px-5 pt-2 pb-[max(20px,env(safe-area-inset-bottom))]">{children}</div>
      </div>
    </dialog>
  )
}
