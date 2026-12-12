/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect } from "react"
import { readKeptKey, SignedOut } from "../api.ts"

/**
 * While the history is open, calls `signedOut` once the session has ended (signed out from another browser, or
 * expired), and for a kept key `lock` once the server no longer keeps it (Lock in another tab, or the 7 days are over).
 * Checks every minute and when the tab shows again; any other failure changes nothing.
 */
export function useSessionCheck(active: boolean, kept: boolean, lock: () => void, signedOut: () => void) {
  useEffect(() => {
    if (!active) return
    const check = () =>
      readKeptKey().then(
        (key) => kept && key === null && lock(),
        (error) => error instanceof SignedOut && signedOut()
      )
    const timer = setInterval(check, 60_000)
    addEventListener("visibilitychange", check)
    return () => {
      clearInterval(timer)
      removeEventListener("visibilitychange", check)
    }
  }, [active, kept, lock, signedOut])
}
