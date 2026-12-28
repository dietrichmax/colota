/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"

/** A phone or tablet. Chrome calls a screen that also takes a pen a fine pointer, but never one that hovers. */
export const TOUCH = "(pointer: coarse), (hover: none)"

/** Whether the window matches a media query, for what CSS alone can't decide. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const list = matchMedia(query)
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener("change", update)
    return () => list.removeEventListener("change", update)
  }, [query])
  return matches
}
