/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Bytes, fromBase64Url, text, toBase64Url } from "../history/bytes.ts"

/** A live link's ID, which the server knows, and the key its points are sealed under, which only the link holds. */
export type LiveLink = { id: string; key: Bytes }

/** A live block opens with `openBlock` under this label; another link's block has another key and doesn't open. */
export const LIVE_LABEL = text.encode("colota/live/v1")

/** The link in the page's fragment, so the key never reaches a server log; null for anything else. */
export function liveLinkFrom(hash: string): LiveLink | null {
  const match = /^#live=([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(hash)
  if (!match) return null
  const [id, key] = [fromBase64Url(match[1]), fromBase64Url(match[2])]
  // One spelling per link, as the server reads the ID.
  if (toBase64Url(id) !== match[1] || toBase64Url(key) !== match[2]) return null
  return { id: match[1], key }
}

export const liveKeyOf = (key: Bytes): Promise<CryptoKey> =>
  crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"])
