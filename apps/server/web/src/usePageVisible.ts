/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"

const visible = () => document.visibilityState === "visible"

/** Whether this tab is the one shown, so work meant for the person in front of it waits while it is hidden. */
export function usePageVisible(): boolean {
  const [shown, setShown] = useState(visible)
  useEffect(() => {
    const update = () => setShown(visible())
    addEventListener("visibilitychange", update)
    return () => removeEventListener("visibilitychange", update)
  }, [])
  return shown
}
