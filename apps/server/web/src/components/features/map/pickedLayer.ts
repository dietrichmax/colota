/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { MapLayer } from "../../../api/map.ts"
import { store, stored } from "../../../utils/browserStorage.ts"

const PICKED = "colota-map-layer"

/** The layer picked last in this browser, null for the basemap or once the layer is gone. */
export function pickedLayer(layers: MapLayer[]): MapLayer | null {
  const id = stored(PICKED)
  return layers.find((layer) => layer.id === id) ?? null
}

export const keepPicked = (layer: MapLayer | null) => store(PICKED, layer?.id ?? null)

/** What Map layers switches on and off over the layer. */
type Overlay = "photos" | "hillshade" | "terrain"

/** Whether the map showed this last in this browser. */
export const isOnMap = (overlay: Overlay) => stored(`colota-map-${overlay}`) === "on"

export const keepOnMap = (overlay: Overlay, on: boolean) => store(`colota-map-${overlay}`, on ? "on" : null)
