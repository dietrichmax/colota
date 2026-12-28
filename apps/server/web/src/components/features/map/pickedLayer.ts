/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { MapLayer } from "../../../api/map.ts"

const PICKED = "colota-map-layer"

/** The layer picked last in this browser, null for the basemap or once the layer is gone. */
export function pickedLayer(layers: MapLayer[]): MapLayer | null {
  try {
    const id = localStorage.getItem(PICKED)
    return layers.find((layer) => layer.id === id) ?? null
  } catch {
    // A browser that blocks site data throws, also for a live link's viewer.
    return null
  }
}

export function keepPicked(layer: MapLayer | null) {
  try {
    if (layer) localStorage.setItem(PICKED, layer.id)
    else localStorage.removeItem(PICKED)
  } catch {
    // The pick then holds until the map closes.
  }
}
