/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { isPlaceId } from "../../../../../packages/shared/src/places.ts"
import { readList } from "../api/history.ts"
import { blockKeyOf } from "../history/keys.ts"
import { type AnyList, changeList, type ListKind, openList, UnreadableList } from "../utils/sealedList.ts"

/** The account's photo choices (FORMATS.md): the photos it hides, oldest choice first, and the places that show none. */
export type PhotoChoices = AnyList & { hidden: ReadonlySet<string>; placesOff: ReadonlySet<string> }

const PHOTO_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const isPhotoId = (value: unknown): value is string => typeof value === "string" && PHOTO_ID.test(value)

type Entry = { hidden?: unknown; photosOff?: unknown } | null

function photoChoicesOf(value: unknown): PhotoChoices | null {
  const fields = value as Record<string, unknown> | null
  if (typeof fields !== "object" || !Array.isArray(fields?.choices)) return null
  const entries: Entry[] = fields.choices
  return {
    fields,
    entries,
    hidden: new Set(entries.map((entry) => entry?.hidden).filter(isPhotoId)),
    placesOff: new Set(entries.map((entry) => entry?.photosOff).filter(isPlaceId))
  }
}

export const PHOTO_CHOICES: ListKind<PhotoChoices> = {
  path: "photo-choices",
  field: "choices",
  label: "colota/photo-choices/v1",
  empty: { fields: {}, entries: [], hidden: new Set(), placesOff: new Set() },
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

/** The list for the place `other` merged into `keep`: photos stay off when they were off at either. */
export const withPhotosMerged = (list: PhotoChoices, keep: string, other: string) =>
  list.placesOff.has(other) ? withPlacePhotos(list, keep, false) : list

/** Throws `UnreadableList` for a list that doesn't open under this seed. */
export async function readPhotoChoices(recoveryKey: Uint8Array): Promise<PhotoChoices> {
  const [blockKey, { sealed }] = await Promise.all([blockKeyOf(recoveryKey), readList(PHOTO_CHOICES)])
  const list = await openList(blockKey, PHOTO_CHOICES, sealed)
  if (!list) throw new UnreadableList()
  return list
}

export const changePhotoChoices = async (recoveryKey: Uint8Array, edit: (list: PhotoChoices) => PhotoChoices) =>
  changeList(await blockKeyOf(recoveryKey), PHOTO_CHOICES, edit)
