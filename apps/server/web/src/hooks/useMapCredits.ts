/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre } from "maplibre-gl"
import { useCallback, useState } from "react"
import type { MapLayer } from "../api/map.ts"
import { type Credit, creditsFrom } from "../components/features/map/credits.ts"
import { typedCredits } from "../components/features/map/mapSetup.ts"

function creditsOf(map: MapLibre): Credit[] {
  const ids = Object.keys(map.getStyle()?.sources ?? {})
  const named = ids.flatMap((id) => map.getSource(id)?.attribution ?? [])
  return [...new Set(named)].flatMap(creditsFrom)
}

/** The credits of the map that shows: the admin's, or else the ones its style names, read from the map `watch` gets. */
export function useMapCredits(layer: MapLayer | null) {
  const [named, setNamed] = useState<Credit[]>([])
  const watch = useCallback((map: MapLibre) => {
    const read = () => setNamed(creditsOf(map))
    map.on("style.load", read)
    // A source's credits can come with its TileJSON, after the style.
    map.on("sourcedata", (event) => {
      if (event.sourceDataType === "metadata" && map.getSource(event.sourceId)?.attribution) read()
    })
  }, [])
  return { credits: typedCredits(layer) ?? named, watch }
}
