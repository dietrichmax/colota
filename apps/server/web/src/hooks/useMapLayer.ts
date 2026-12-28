/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre } from "maplibre-gl"
import { type RefObject, useState } from "react"
import type { MapLayer } from "../api/map.ts"
import { LAYERS, styleOf } from "../components/features/map/mapSetup.ts"
import { keepPicked, pickedLayer } from "../components/features/map/pickedLayer.ts"

/** The layer a map shows, the one picked last in this browser, null for the basemap, and what switches it. */
export function useMapLayer(map: RefObject<MapLibre | null>, switchable = true) {
  const [layer, setLayer] = useState(() => (switchable ? pickedLayer(LAYERS) : null))

  function pickLayer(picked: MapLayer | null) {
    if (picked?.id === layer?.id) return
    setLayer(picked)
    keepPicked(picked)
    map.current!.setStyle(styleOf(picked), { diff: false })
  }

  return [layer, pickLayer] as const
}
