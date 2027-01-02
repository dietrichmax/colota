/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useMemo, useState } from "react"
import type { StyleSpecification } from "@maplibre/maplibre-react-native"
import { MAP_GLYPHS_URL, MAP_STYLE_URL_DARK, MAP_STYLE_URL_LIGHT } from "../constants"
import { rasterStyle, type MapLayer } from "../utils/mapLayers"

const GLYPHS_TIMEOUT_MS = 5000

/**
 * What the map draws, undefined until it is known: the basemap's address, or `layer` in its place. A raster layer has
 * no font for the names and numbers of the stays, so it takes the basemap's and the style before stays until it's read.
 */
export function useMapStyle(
  basemap: string | undefined,
  layer: MapLayer | null
): string | StyleSpecification | undefined {
  const [read, setRead] = useState<string | null>()
  const isDefault = basemap === MAP_STYLE_URL_LIGHT || basemap === MAP_STYLE_URL_DARK
  const ownBasemap = layer?.type === "raster" && !isDefault ? basemap : undefined

  useEffect(() => {
    if (!ownBasemap) return
    let current = true
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), GLYPHS_TIMEOUT_MS)
    fetch(ownBasemap, { signal: controller.signal })
      .then((response) => response.json())
      .then((style) => (typeof style?.glyphs === "string" ? style.glyphs : null))
      .catch(() => null)
      .then((glyphs) => {
        clearTimeout(timeout)
        if (current) setRead(glyphs)
      })
    return () => {
      current = false
      controller.abort()
      clearTimeout(timeout)
    }
  }, [ownBasemap])

  const glyphs = isDefault ? MAP_GLYPHS_URL : read
  const style = useMemo(() => {
    if (!basemap || !layer) return basemap
    if (layer.type === "style") return layer.url
    return glyphs === undefined ? undefined : rasterStyle(layer, glyphs)
  }, [basemap, layer, glyphs])

  const [drawn, setDrawn] = useState(style)
  if (style !== undefined && style !== drawn) setDrawn(style)
  return style ?? drawn
}
