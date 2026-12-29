/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { readList } from "../api/history.ts"
import { blockKeyOf } from "../history/keys.ts"
import { type AnyList, changeList, type ListKind, openList, UnreadableList } from "../utils/sealedList.ts"

/** The account's photos list (FORMATS.md): `key` is the user's Immich API key, null while they aren't connected. */
export type PhotoList = AnyList & { key: string | null }

const isKey = (key: unknown): key is string => typeof key === "string" && /^[\x21-\x7e]{1,200}$/.test(key)

function photoListOf(value: unknown): PhotoList | null {
  const fields = value as Record<string, unknown> | null
  if (typeof fields !== "object" || !Array.isArray(fields?.photos)) return null
  return { fields, entries: fields.photos, key: isKey(fields.key) ? fields.key : null }
}

export const PHOTO_LIST: ListKind<PhotoList> = {
  path: "photos",
  field: "photos",
  label: "colota/photos/v1",
  empty: { fields: {}, entries: [], key: null },
  listOf: photoListOf
}

/** The list with this API key, or without one for null; everything else stays. */
export function withKey(list: PhotoList, key: string | null): PhotoList {
  const { key: _, ...fields } = list.fields
  return { ...list, fields: key === null ? fields : { ...fields, key }, key }
}

/** Throws `UnreadableList` for a list that doesn't open under this seed. */
export async function readPhotoList(recoveryKey: Uint8Array): Promise<PhotoList> {
  const [blockKey, { sealed }] = await Promise.all([blockKeyOf(recoveryKey), readList(PHOTO_LIST)])
  const list = await openList(blockKey, PHOTO_LIST, sealed)
  if (!list) throw new UnreadableList()
  return list
}

export async function storeKey(recoveryKey: Uint8Array, key: string | null): Promise<void> {
  await changeList(await blockKeyOf(recoveryKey), PHOTO_LIST, (list) => withKey(list, key))
}
