/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import { readPointDays } from "../api/history.ts"

// Every read counts against the account's limit, so months paged past quickly are never asked for.
const REST_MS = 200

/** The days with points in the month that starts on `month`, read once and put into `kept`; null while unknown or without `kept`. */
export function usePointDays(kept: Map<string, Set<string>> | null, month: string): Set<string> | null {
  const [, setReads] = useState(0)
  const known = kept?.get(month) ?? null

  useEffect(() => {
    if (!kept || known) return
    const rest = setTimeout(async () => {
      const days = await readPointDays(month).catch(() => null)
      if (!days) return
      kept.set(month, days)
      setReads((n) => n + 1)
    }, REST_MS)
    return () => clearTimeout(rest)
  }, [kept, month, known])

  return known
}
