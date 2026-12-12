/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { concat, frame, fromBase64, jsonOf, text, toBase64, toBase64Url } from "../history/bytes.ts"

/** A place the user named (FORMATS.md, Places): every stay within `radius` metres of its centre takes its name. */
export type NamedPlace = {
  id: string
  name: string
  latitude: number
  longitude: number
  radius: number
  added: number
}

type Fields = Record<string, unknown>

/**
 * The list as it opened. `entries` keeps the stored `places` array as it is, unknown fields and entries this reader
 * skips included, so a write keeps what a newer app added; `places` are the ones it can read.
 */
export type PlaceList = { fields: Fields; entries: unknown[]; places: NamedPlace[] }

export const EMPTY_LIST: PlaceList = { fields: {}, entries: [], places: [] }
export const RADII = [25, 50, 100, 200]
export const DEFAULT_RADIUS = 50
export const MAX_NAME = 100

const LABEL = text.encode("colota/places/v1")
const MIN_PLAINTEXT = 1024
const MAX_PLAINTEXT = 256 * 1024
const YEAR_2000 = 946_684_800
// 16 bytes as base64url without padding: the last character carries four bits that must be zero.
const ID = /^[A-Za-z0-9_-]{21}[AQgw]$/

export const isPlaceId = (value: unknown): value is string => typeof value === "string" && ID.test(value)
const CONTROL = /\p{Cc}/u

/** The list is too long to seal within 256 KiB. */
export class TooManyPlaces extends Error {}

const e7 = (degrees: number) => Math.round(degrees * 1e7)

const whole = (value: unknown, min: number, max: number) =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max

export function isName(value: unknown): value is string {
  if (typeof value !== "string" || CONTROL.test(value)) return false
  const length = [...value].length
  return length >= 1 && length <= MAX_NAME
}

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function placeOf(entry: unknown): NamedPlace | null {
  if (!isObject(entry)) return null
  const { id, name, lat, lon, radius, added } = entry
  const valid =
    isPlaceId(id) &&
    isName(name) &&
    whole(lat, -900_000_000, 900_000_000) &&
    whole(lon, -1_800_000_000, 1_800_000_000) &&
    whole(radius, 10, 1000) &&
    whole(added, YEAR_2000, Number.MAX_SAFE_INTEGER)
  if (!valid) return null
  return {
    id,
    name,
    latitude: (lat as number) / 1e7,
    longitude: (lon as number) / 1e7,
    radius: radius as number,
    added: added as number
  }
}

/** The places a reader takes: each readable one once, by its first `id`. */
function readable(entries: unknown[]): NamedPlace[] {
  const seen = new Set<string>()
  return entries.flatMap((entry) => {
    const place = placeOf(entry)
    if (!place || seen.has(place.id)) return []
    seen.add(place.id)
    return [place]
  })
}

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
  if (!isObject(fields) || !Array.isArray(fields.places)) return null
  return { fields, entries: fields.places, places: readable(fields.places) }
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

/**
 * The list with `place` in place of the entry a reader takes for its `id`, keeping that entry's unknown fields, or at
 * the end.
 */
export function withPlace(list: PlaceList, place: NamedPlace): PlaceList {
  const fields = {
    id: place.id,
    name: place.name,
    lat: e7(place.latitude),
    lon: e7(place.longitude),
    radius: place.radius,
    added: place.added
  }
  const at = list.entries.findIndex((entry) => placeOf(entry)?.id === place.id)
  const entries =
    at < 0
      ? [...list.entries, fields]
      : list.entries.map((entry, i) => (i === at ? { ...(entry as Fields), ...fields } : entry))
  return { ...list, entries, places: readable(entries) }
}

/** False where `place`'s stored centre is the stay's own: a new place there would tie, and `placeAt` keeps the first. */
export const newPlaceTakes = (stay: { latitude: number; longitude: number }, place: NamedPlace | null) =>
  !place || e7(place.latitude) !== e7(stay.latitude) || e7(place.longitude) !== e7(stay.longitude)

/** The list without the place `id`: every entry a reader takes for it goes, and what it skips stays. */
export function withoutPlace(list: PlaceList, id: string): PlaceList {
  const entries = list.entries.filter((entry) => placeOf(entry)?.id !== id)
  return { ...list, entries, places: readable(entries) }
}
