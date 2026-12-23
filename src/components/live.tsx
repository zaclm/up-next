'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { markListSeen } from '@/app/actions'

const EVERY_MS = 8_000
const RETRY_MS = 20_000

/**
 * Keeps an open group page current: asks for the group's pulse every few seconds while the
 * page is on screen, and right away when you come back to it, then reloads the page's data
 * only if something changed. Stops while the phone is locked or another tab is in front.
 */
export function LiveGroup({ listId, pulse }: { listId: string; pulse: string }) {
  const router = useRouter()
  const shown = useRef(pulse)
  // The pulse we already reloaded for, so a slow reload isn't started twice; a reload that
  // never arrived is tried again after a while.
  const asked = useRef<{ v: string; at: number } | null>(null)
  useEffect(() => {
    shown.current = pulse
  }, [pulse])

  useEffect(() => {
    let stopped = false
    let busy = false
    const check = async () => {
      if (stopped || busy || document.visibilityState !== 'visible') return
      busy = true
      try {
        const res = await fetch(`/api/lists/${listId}/pulse`, { cache: 'no-store' })
        if (res.status === 401 || res.status === 404) stopped = true
        else if (res.ok) {
          const { v } = (await res.json()) as { v: string }
          const waiting = asked.current?.v === v && Date.now() - asked.current.at < RETRY_MS
          if (!stopped && v !== shown.current && !waiting) {
            asked.current = { v, at: Date.now() }
            router.refresh()
          }
        }
      } catch {
        // Offline for a moment: the next check tries again.
      } finally {
        busy = false
      }
    }
    const timer = setInterval(check, EVERY_MS)
    const back = () => void check()
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('focus', back)
    }
  }, [listId, router])
  return null
}

/**
 * Tells the server you've seen this chat, so its new games stop being new next time. Runs
 * again when games arrive while you're looking, so they don't come back as new later.
 */
export function MarkListSeen({ listId, pulse }: { listId: string; pulse: string }) {
  useEffect(() => {
    void markListSeen(listId)
  }, [listId, pulse])
  return null
}
