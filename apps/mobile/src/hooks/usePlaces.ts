/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { useFocusEffect } from "@react-navigation/native"
import type { NamedPlace } from "@colota/shared"
import { readPlaces } from "../utils/placeStore"
import { syncPlaces } from "../utils/placeSync"
import { logger } from "../utils/logger"

/**
 * The named places, read on every focus, since they are named on a screen of their own, and again when a sync with
 * Colota Server changed them; null while they load or when they can't be read, so the day still shows and nothing
 * offers to name a place on a list that may be missing some.
 */
export function usePlaces(): NamedPlace[] | null {
  const [places, setPlaces] = useState<NamedPlace[] | null>(null)

  useFocusEffect(
    useCallback(() => {
      let current = true
      const show = () =>
        readPlaces()
          .then((list) => {
            if (current) setPlaces(list.places)
          })
          .catch((err) => {
            logger.error("[usePlaces] Failed to read the places:", err)
            if (current) setPlaces(null)
          })
      show()
        .then(() => syncPlaces())
        .then((changed) => {
          if (changed && current) return show()
        })
      return () => {
        current = false
      }
    }, [])
  )

  return places
}
