/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { StyleSpecification } from "@maplibre/maplibre-react-native"

/** A map an admin of the paired server added for everyone: tiles of 256 px, or a MapLibre style, which ignores the zooms. */
export type MapLayer = {
  id: string
  type: "raster" | "style"
  name: string
  url: string
  /** Plain text, empty only for a style, whose own credits show then. */
  attribution: string
  minZoom: number
  maxZoom: number
}

function isMapLayer(value: any): value is MapLayer {
  const { id, type, name, url, attribution } = value ?? {}
  return (
    (type === "raster" || type === "style") &&
    [id, name, url, attribution].every((text) => typeof text === "string") &&
    // The server also takes plain HTTP to localhost, which on a phone is the phone itself.
    /^https:\/\//i.test(url)
  )
}

/** The layers in the JSON array `text` that this app can draw. */
export function layersOf(text: string | null): MapLayer[] {
  const layers: unknown = JSON.parse(text ?? "[]")
  return Array.isArray(layers) ? layers.filter(isMapLayer) : []
}

/** A style around a raster layer's tiles. The names and numbers of the stays need `glyphs`. */
export const rasterStyle = ({ url, minZoom, maxZoom }: MapLayer, glyphs: string | null): StyleSpecification => ({
  version: 8,
  ...(glyphs && { glyphs }),
  sources: { layer: { type: "raster", tiles: [url], tileSize: 256, minzoom: minZoom, maxzoom: maxZoom } },
  layers: [{ id: "layer", type: "raster", source: "layer" }]
})
