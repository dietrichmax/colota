/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** Reads once and keeps the answer in `kept`; a failed read isn't kept, so the next call reads again. */
export function readOnce<T>(kept: { current: Promise<T> | null }, read: () => Promise<T>): Promise<T> {
  if (kept.current) return kept.current
  const reading = read()
  kept.current = reading
  reading.catch(() => {
    if (kept.current === reading) kept.current = null
  })
  return reading
}
