/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect } from "react"
import { readKeptKey } from "./api.ts"

/**
 * While the history is kept unlocked, calls `lock` once the server no longer keeps the key: Lock in another tab, or
 * the 7 days are over. Checks every minute and when the tab shows again; a failed check changes nothing.
 */
export function useKeptCheck(active: boolean, lock: () => void) {
  useEffect(() => {
    if (!active) return
    const check = () =>
      readKeptKey().then(
        (key) => key === null && lock(),
        () => {}
      )
    const timer = setInterval(check, 60_000)
    addEventListener("visibilitychange", check)
    return () => {
      clearInterval(timer)
      removeEventListener("visibilitychange", check)
    }
  }, [active, lock])
}
