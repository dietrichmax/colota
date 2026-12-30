/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** What this browser keeps under `key`, null for nothing or when it blocks site data. */
export function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    // A browser that blocks site data throws, also for a live link's viewer.
    return null
  }
}

/** Keeps `value` for the next visit, or forgets it for null. A browser that blocks site data keeps nothing. */
export function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    return
  }
}
