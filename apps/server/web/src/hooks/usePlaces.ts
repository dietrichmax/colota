/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { readPlaces, SignedOut } from "../api.ts"
import { blockKeyOf } from "../history/keys.ts"
import { changePlaces } from "../places/changePlaces.ts"
import { openPlaces } from "../places/placeList.ts"
import type { NamedPlace, PlaceList } from "../../../../../packages/shared/src/places.ts"

/**
 * The account's named places, read once per seed; null while they load or when they can't be read (`failed`), so the
 * history still shows and nothing offers to name a place on a list that may be missing some. `change` stores an edit
 * and throws when it fails.
 */
export function usePlaces(recoveryKey: Uint8Array, onSignedOut: () => void) {
  const blockKey = useMemo(() => blockKeyOf(recoveryKey), [recoveryKey])
  const [places, setPlaces] = useState<NamedPlace[] | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let current = true
    Promise.all([blockKey, readPlaces()])
      .then(([key, stored]) => openPlaces(key, stored.places))
      .then(
        (list) => {
          if (!current) return
          setPlaces(list?.places ?? null)
          setFailed(list === null)
        },
        (error) => {
          if (!current) return
          if (error instanceof SignedOut) onSignedOut()
          else setFailed(true)
        }
      )
    return () => {
      current = false
    }
  }, [blockKey, onSignedOut])

  const change = useCallback(
    async (edit: (list: PlaceList) => PlaceList) => setPlaces((await changePlaces(await blockKey, edit)).places),
    [blockKey]
  )
  return { places, failed, change }
}
