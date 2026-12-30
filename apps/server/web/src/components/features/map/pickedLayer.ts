/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { MapLayer } from "../../../api/map.ts"
import { store, stored } from "../../../utils/browserStorage.ts"

const PICKED = "colota-map-layer"
const PHOTOS = "colota-map-photos"

/** The layer picked last in this browser, null for the basemap or once the layer is gone. */
export function pickedLayer(layers: MapLayer[]): MapLayer | null {
  const id = stored(PICKED)
  return layers.find((layer) => layer.id === id) ?? null
}

export const keepPicked = (layer: MapLayer | null) => store(PICKED, layer?.id ?? null)

/** Whether the map showed photos last in this browser. */
export const photosOnMap = () => stored(PHOTOS) === "on"

export const keepPhotosOnMap = (on: boolean) => store(PHOTOS, on ? "on" : null)
