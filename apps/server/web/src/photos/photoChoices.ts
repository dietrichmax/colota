/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { isPlaceId } from "../../../../../packages/shared/src/places.ts"
import { readList } from "../api/history.ts"
import { blockKeyOf } from "../history/keys.ts"
import { type AnyList, changeList, type ListKind, openList, UnreadableList } from "../utils/sealedList.ts"

/** A photo added to a place by hand. `month` is the one Immich is asked for to find it, such as `2026-12`. */
type Added = { photo: string; place: string; month: string }

/**
 * The account's photo choices (FORMATS.md): the photos it hides, oldest choice first, the places that show none, the
 * photos added to places and whether an uploaded photo without a location gets one.
 */
export type PhotoChoices = AnyList & {
  hidden: ReadonlySet<string>
  placesOff: ReadonlySet<string>
  added: readonly Added[]
  addsLocation: boolean
}

const PHOTO_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const isPhotoId = (value: unknown): value is string => typeof value === "string" && PHOTO_ID.test(value)

const MONTH = /^[0-9]{4}-(0[1-9]|1[0-2])$/

type Entry = { hidden?: unknown; photosOff?: unknown; added?: unknown; place?: unknown; month?: unknown } | null

const addedOf = (entry: Entry): Added[] =>
  isPhotoId(entry?.added) && isPlaceId(entry.place) && typeof entry.month === "string" && MONTH.test(entry.month)
    ? [{ photo: entry.added, place: entry.place, month: entry.month }]
    : []

function photoChoicesOf(value: unknown): PhotoChoices | null {
  const fields = value as Record<string, unknown> | null
  if (typeof fields !== "object" || !Array.isArray(fields?.choices)) return null
  const entries: Entry[] = fields.choices
  return {
    fields,
    entries,
    hidden: new Set(entries.map((entry) => entry?.hidden).filter(isPhotoId)),
    placesOff: new Set(entries.map((entry) => entry?.photosOff).filter(isPlaceId)),
    added: entries.flatMap(addedOf),
    addsLocation: fields.addLocation !== false
  }
}

export const PHOTO_CHOICES: ListKind<PhotoChoices> = {
  path: "photo-choices",
  field: "choices",
  label: "colota/photo-choices/v1",
  empty: { fields: {}, entries: [], hidden: new Set(), placesOff: new Set(), added: [], addsLocation: true },
  listOf: photoChoicesOf
}

const withEntries = (list: PhotoChoices, choices: unknown[]) => photoChoicesOf({ ...list.fields, choices })!

export const withHidden = (list: PhotoChoices, photo: string) =>
  list.hidden.has(photo) ? list : withEntries(list, [...list.entries, { hidden: photo }])

export const withShown = (list: PhotoChoices, photo: string) =>
  withEntries(
    list,
    list.entries.filter((entry) => (entry as Entry)?.hidden !== photo)
  )

/** The list with photos on or off at a place. */
export function withPlacePhotos(list: PhotoChoices, place: string, on: boolean): PhotoChoices {
  if (on !== list.placesOff.has(place)) return list
  if (!on) return withEntries(list, [...list.entries, { photosOff: place }])
  return withEntries(
    list,
    list.entries.filter((entry) => (entry as Entry)?.photosOff !== place)
  )
}

export const addedTo = (list: PhotoChoices, place: string) => list.added.filter((added) => added.place === place)

export function withAdded(list: PhotoChoices, place: string, photos: readonly Omit<Added, "place">[]): PhotoChoices {
  const there = new Set(addedTo(list, place).map(({ photo }) => photo))
  const added = photos
    .filter(({ photo }) => !there.has(photo))
    .map(({ photo, month }) => ({ added: photo, place, month }))
  return added.length ? withEntries(list, [...list.entries, ...added]) : list
}

export function withoutAdded(list: PhotoChoices, place: string, photos: readonly string[]): PhotoChoices {
  const removed = new Set<unknown>(photos)
  return withEntries(
    list,
    list.entries.filter((entry) => {
      const { added, place: at } = (entry as Entry) ?? {}
      return at !== place || !removed.has(added)
    })
  )
}

/** The list with these photos of the user's added to a place, with their `month` as it is now and none of them hidden. */
export function withUploaded(list: PhotoChoices, place: string, photos: readonly Omit<Added, "place">[]): PhotoChoices {
  const ids = photos.map(({ photo }) => photo)
  return withAdded(withoutAdded(ids.reduce(withShown, list), place, ids), place, photos)
}

/** The list with a location added to uploaded photos without one, or not. */
export function withAddsLocation(list: PhotoChoices, on: boolean): PhotoChoices {
  if (on === list.addsLocation) return list
  const { addLocation: _, ...fields } = list.fields
  return { ...list, fields: on ? fields : { ...fields, addLocation: false }, addsLocation: on }
}

/**
 * The list for the place `other` merged into `keep`: photos stay off when they were off at either, and the ones added to
 * `other` are added to `keep` too. They also stay with `other`, in case merging the places themselves fails.
 */
export function withPhotosMerged(list: PhotoChoices, keep: string, other: string): PhotoChoices {
  const off = list.placesOff.has(other) ? withPlacePhotos(list, keep, false) : list
  return withAdded(off, keep, addedTo(list, other))
}

/** Throws `UnreadableList` for a list that doesn't open under this seed. */
export async function readPhotoChoices(recoveryKey: Uint8Array): Promise<PhotoChoices> {
  const [blockKey, { sealed }] = await Promise.all([blockKeyOf(recoveryKey), readList(PHOTO_CHOICES)])
  const list = await openList(blockKey, PHOTO_CHOICES, sealed)
  if (!list) throw new UnreadableList()
  return list
}

export const changePhotoChoices = async (recoveryKey: Uint8Array, edit: (list: PhotoChoices) => PhotoChoices) =>
  changeList(await blockKeyOf(recoveryKey), PHOTO_CHOICES, edit)
