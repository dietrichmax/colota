/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { concat, frame, fromBase64, jsonOf, text, toBase64, toBase64Url } from "../history/bytes.ts"
import { EMPTY_LIST, type PlaceList, placeListOf } from "../../../../../packages/shared/src/places.ts"

const LABEL = text.encode("colota/places/v1")
const MIN_PLAINTEXT = 1024
const MAX_PLAINTEXT = 256 * 1024

/** The list is too long to seal within 256 KiB. */
export class TooManyPlaces extends Error {}

/** The list sealed as `base64`, empty when nothing was stored yet, or null when it doesn't open under this key. */
export async function openPlaces(blockKey: CryptoKey, base64: string | null): Promise<PlaceList | null> {
  if (base64 === null) return EMPTY_LIST
  let fields: unknown
  try {
    const sealed = fromBase64(base64)
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData: frame([LABEL]) },
      blockKey,
      sealed.subarray(12)
    )
    fields = jsonOf(new Uint8Array(plaintext))
  } catch {
    return null
  }
  return placeListOf(fields)
}

/** The list as FORMATS.md seals it: JSON padded with spaces to a power of two from 1 KiB, under the block key. */
export async function sealPlaces(blockKey: CryptoKey, list: PlaceList): Promise<string> {
  const json = text.encode(JSON.stringify({ ...list.fields, places: list.entries }))
  let size = MIN_PLAINTEXT
  while (size < json.length) size *= 2
  if (size > MAX_PLAINTEXT) throw new TooManyPlaces()
  const plaintext = new Uint8Array(size).fill(0x20)
  plaintext.set(json)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: frame([LABEL]) },
    blockKey,
    plaintext
  )
  return toBase64(concat(iv, new Uint8Array(sealed)))
}

export const newPlaceId = () => toBase64Url(crypto.getRandomValues(new Uint8Array(16)))
