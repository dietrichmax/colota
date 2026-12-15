/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { toBase64Url } from "../history/bytes.ts"
import { type ListKind } from "../utils/sealedList.ts"
import { EMPTY_LIST, type PlaceList, placeListOf } from "../../../../../packages/shared/src/places.ts"

export const PLACE_LIST: ListKind<PlaceList> = {
  path: "places",
  field: "places",
  label: "colota/places/v1",
  empty: EMPTY_LIST,
  listOf: placeListOf
}

export const newPlaceId = () => toBase64Url(crypto.getRandomValues(new Uint8Array(16)))
