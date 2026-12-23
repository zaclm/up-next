'use client'

import { useEffect } from 'react'

/**
 * Tells the styles when a phone's keyboard is open, and how much room is left above it:
 * html[data-keyboard=open], --vvh (visible height), --vvt (how far iPhone pushed the page up)
 * and --kb (height covered at the bottom). Android shrinks the page by itself, iPhone lays the
 * keyboard over it; both end up as the same visible height here. globals.css does the rest.
 */
export function KeyboardWatcher() {
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv || !window.matchMedia('(pointer: coarse)').matches) return
    const root = document.documentElement
    let width = vv.width
    let full = vv.height
    const apply = () => {
      if (vv.scale > 1.01) return // zoomed in, not typing
      if (Math.abs(vv.width - width) > 1) {
        // Turned the phone: measure again.
        width = vv.width
        full = vv.height
      }
      full = Math.max(full, vv.height)
      // The browser's own bars come and go by about 60px; a keyboard takes far more.
      if (full - vv.height > 120) {
        root.dataset.keyboard = 'open'
        root.style.setProperty('--vvh', `${Math.round(vv.height)}px`)
        root.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`)
        root.style.setProperty('--kb', `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`)
      } else if (root.dataset.keyboard) {
        clear()
      }
    }
    const clear = () => {
      delete root.dataset.keyboard
      for (const v of ['--vvh', '--vvt', '--kb']) root.style.removeProperty(v)
    }
    vv.addEventListener('resize', apply)
    vv.addEventListener('scroll', apply)
    return () => {
      vv.removeEventListener('resize', apply)
      vv.removeEventListener('scroll', apply)
      clear()
    }
  }, [])
  return null
}
