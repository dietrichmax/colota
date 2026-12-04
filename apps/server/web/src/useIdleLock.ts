/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect } from "react"

export const IDLE_MINUTES = 30
const INPUT = ["pointerdown", "keydown", "wheel", "touchstart"] as const
const WAKE = ["visibilitychange", "pageshow"] as const

/**
 * Calls `lock` after `IDLE_MINUTES` without input while `active`, and when the page is left. It compares the clock,
 * because timers stop in background tabs and while the computer sleeps.
 */
export function useIdleLock(active: boolean, lock: () => void) {
  useEffect(() => {
    if (!active) return
    let lastInput = Date.now()
    const touch = () => (lastInput = Date.now())
    const check = () => Date.now() - lastInput >= IDLE_MINUTES * 60_000 && lock()
    const timer = setInterval(check, 60_000)
    for (const event of INPUT) addEventListener(event, touch, { passive: true })
    for (const event of WAKE) addEventListener(event, check)
    addEventListener("pagehide", lock)
    return () => {
      clearInterval(timer)
      for (const event of INPUT) removeEventListener(event, touch)
      for (const event of WAKE) removeEventListener(event, check)
      removeEventListener("pagehide", lock)
    }
  }, [active, lock])
}
