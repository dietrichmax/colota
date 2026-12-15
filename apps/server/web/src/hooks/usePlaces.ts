/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { PLACE_LIST } from "../places/placeList.ts"
import { useSealedList } from "./useSealedList.ts"

/** The account's named places, null while they load or when they can't be read, beside the whole `list` they came in. */
export function usePlaces(recoveryKey: Uint8Array, onSignedOut: () => void) {
  const { list, failed, change } = useSealedList(PLACE_LIST, recoveryKey, onSignedOut)
  return { places: list?.places ?? null, list, failed, change }
}
