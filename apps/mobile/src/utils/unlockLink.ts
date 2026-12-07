/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** A browser's unlock code, `colota://unlock?id=<id>&key=<key>`: the request and the SHA-256 of its one-time key. */
export type UnlockLink = { id: string; key: string }

const ID = /^[0-9a-f-]{36}$/
const KEY = /^[A-Za-z0-9_-]{43}$/

/** The unlock code a link's two parameters describe, or null when either can't be one. */
export function readUnlockLink(id: unknown, key: unknown): UnlockLink | null {
  if (typeof id !== "string" || typeof key !== "string" || !ID.test(id) || !KEY.test(key)) return null
  return { id, key }
}
