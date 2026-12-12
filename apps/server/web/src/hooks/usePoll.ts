/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"

/**
 * Reads at once and then every `ms` while `active`, until `done` holds for an answer. A failed read keeps the last
 * answer. `read` and `done` must keep their identity across renders.
 */
export function usePoll<T>(read: () => Promise<T>, active: boolean, ms: number, done?: (value: T) => boolean) {
  const [value, setValue] = useState<T>()

  useEffect(() => {
    if (!active) return
    let stopped = false
    const poll = () =>
      read().then(
        (next) => {
          if (stopped) return
          setValue(next)
          if (done?.(next)) stop()
        },
        () => {}
      )
    const timer = setInterval(poll, ms)
    const stop = () => {
      stopped = true
      clearInterval(timer)
    }
    poll()
    return stop
  }, [read, active, ms, done])

  return value
}
