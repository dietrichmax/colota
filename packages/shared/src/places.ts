/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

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
export const MAX_RADIUS = 1000
export const MAX_NAME = 100

const YEAR_2000 = 946_684_800
// 16 bytes as base64url without padding: the last character carries four bits that must be zero.
const ID = /^[A-Za-z0-9_-]{21}[AQgw]$/

export const isPlaceId = (value: unknown): value is string => typeof value === "string" && ID.test(value)
const CONTROL = /\p{Cc}/u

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
    whole(radius, 10, MAX_RADIUS) &&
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

/** The list in the parsed JSON `fields`, or null when it isn't one. */
export function placeListOf(fields: unknown): PlaceList | null {
  if (!isObject(fields) || !Array.isArray(fields.places)) return null
  return { fields, entries: fields.places, places: readable(fields.places) }
}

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

const isPair = (pair: unknown): pair is [string, string] =>
  Array.isArray(pair) && pair.length === 2 && isPlaceId(pair[0]) && isPlaceId(pair[1])

/** The places the user kept apart from `id`: the other place of each pair of the list's `apart` that names it. */
export function apartFrom(list: PlaceList, id: string): string[] {
  const pairs = Array.isArray(list.fields.apart) ? list.fields.apart : []
  return pairs.filter(isPair).flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : []))
}

export const keptApart = (list: PlaceList, a: string, b: string) => apartFrom(list, a).includes(b)

/** The list with `a` and `b` kept apart, keeping every pair it holds as it is. */
export function withApart(list: PlaceList, a: string, b: string): PlaceList {
  if (keptApart(list, a, b)) return list
  const pairs = Array.isArray(list.fields.apart) ? list.fields.apart : []
  return { ...list, fields: { ...list.fields, apart: [...pairs, [a, b]] } }
}
