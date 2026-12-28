/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect } from "react"
import { readKeptKey } from "../api/account.ts"

/**
 * While the history is open, asks the server for the kept key every minute and when the tab shows again. An ended
 * session answers 401, which `onSessionEnd` reports, and a key the server no longer keeps (Lock in another tab, or the 7
 * days are over) calls `lock`. Any other failure changes nothing.
 */
export function useSessionCheck(active: boolean, kept: boolean, lock: () => void) {
  useEffect(() => {
    if (!active) return
    const check = () =>
      readKeptKey().then(
        (key) => kept && key === null && lock(),
        () => {}
      )
    const timer = setInterval(check, 60_000)
    addEventListener("visibilitychange", check)
    return () => {
      clearInterval(timer)
      removeEventListener("visibilitychange", check)
    }
  }, [active, kept, lock])
}
