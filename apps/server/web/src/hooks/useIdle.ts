/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useEffectEvent } from "react"

export const IDLE_MINUTES = 30
const INPUT = ["pointerdown", "keydown", "wheel", "touchstart"] as const
const WAKE = ["visibilitychange", "pageshow"] as const

/**
 * Calls `idle` after `IDLE_MINUTES` without input while `active`, unless `busy`. It compares the clock, because timers
 * stop in background tabs and while the computer sleeps.
 */
export function useIdle(active: boolean, busy: boolean, idle: () => void) {
  const onIdle = useEffectEvent(idle)
  useEffect(() => {
    if (!active) return
    let lastInput = Date.now()
    const touch = () => (lastInput = Date.now())
    const check = () => !busy && Date.now() - lastInput >= IDLE_MINUTES * 60_000 && onIdle()
    const timer = setInterval(check, 60_000)
    for (const event of INPUT) addEventListener(event, touch, { passive: true })
    for (const event of WAKE) addEventListener(event, check)
    return () => {
      clearInterval(timer)
      for (const event of INPUT) removeEventListener(event, touch)
      for (const event of WAKE) removeEventListener(event, check)
    }
  }, [active, busy])
}
