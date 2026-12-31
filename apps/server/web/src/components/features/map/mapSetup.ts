/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import {
  type Map as MapLibre,
  type RequestParameters,
  setTrustedTypesPolicy,
  setWorkerUrl,
  type StyleSpecification
} from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"
import { MAP_CREDITS, MAP_STYLE_URL_DARK, MAP_STYLE_URL_LIGHT } from "../../../../../../../packages/shared/src/map.ts"
import { type Basemap, type MapLayer, type MapSource, readMap } from "../../../api/map.ts"
import { mapPolicy } from "../../../utils/trustedTypes.ts"
import { clearOf, type SheetPosition } from "../../ui/sheetPosition.ts"
import type { Credit } from "./credits.ts"

setTrustedTypesPolicy(mapPolicy)
setWorkerUrl(workerUrl)

const NO_MAPS: MapSource = { map: null, layers: [] }
const tag = document.querySelector<HTMLMetaElement>('meta[name="colota-map"]')
// The page names only the basemap. The layers come with the session, which a live link's viewer lacks. Vite's dev
// server writes no basemap, so there the API gives that too. A read that fails or takes 5 s leaves the layers out.
const late = new Promise<MapSource>((resolve) => setTimeout(resolve, 5000, NO_MAPS))
const live = location.hash.startsWith("#live=")
const stored = live ? NO_MAPS : await Promise.race([readMap().catch(() => NO_MAPS), late])
const basemap: Basemap | null = tag ? JSON.parse(tag.content) : stored.map

// The tiles load from here in the browser, so the Colota server never learns which areas are looked at.
const STYLES = basemap
  ? { light: basemap.style, dark: basemap.dark ?? basemap.style }
  : { light: MAP_STYLE_URL_LIGHT, dark: MAP_STYLE_URL_DARK }

/** The fixed credits of the map that shows, null where an admin left them to its style. */
export function typedCredits(layer: MapLayer | null): Credit[] | null {
  const shown = layer ?? basemap
  if (!shown) return MAP_CREDITS
  return shown.attribution ? [{ label: shown.attribution }] : null
}

export const DARK = matchMedia("(prefers-color-scheme: dark)")
export const BASEMAP_HOST = new URL(STYLES.light).host
export const LAYERS = stored.layers
/** Whether maps offer hillshade and 3D terrain, drawn from maps.mxd.codes also beside another basemap. */
export const ELEVATION_OFFERED = !live && (!basemap || basemap.elevation)

/** Keeps what a map is fitted to clear of its edges and of the buttons on its right. */
export const MAP_PADDING = { top: 48, right: 72, bottom: 48, left: 48 }

/** `MAP_PADDING` above a phone's sheet, which the whole screen shows the map without. */
export function paddingOver(map: MapLibre, sheet: SheetPosition | null = null) {
  const { clientWidth, clientHeight } = map.getContainer()
  // MapLibre fits as if the map lay flat, and a tilt draws what is near wider.
  const tilted = clientWidth * 0.17 * Math.sin((map.getPitch() * Math.PI) / 180)
  return {
    ...MAP_PADDING,
    left: MAP_PADDING.left + tilted,
    right: MAP_PADDING.right + tilted,
    ...clearOf(document.fullscreenElement ? null : sheet, clientHeight, MAP_PADDING.top)
  }
}

// Without `glyphs`, MapLibre draws the stays' names in the browser's own font.
const rasterStyle = ({ url, minZoom, maxZoom }: MapLayer): StyleSpecification => ({
  version: 8,
  sources: { layer: { type: "raster", tiles: [url], tileSize: 256, minzoom: minZoom, maxzoom: maxZoom } },
  layers: [{ id: "layer", type: "raster", source: "layer" }]
})

export function styleOf(layer: MapLayer | null) {
  if (layer) return layer.type === "style" ? layer.url : rasterStyle(layer)
  return DARK.matches ? STYLES.dark : STYLES.light
}

/**
 * Names this server to the map's host, which OpenStreetMap's tile policy asks for and the page's own policy hides. The
 * host sees no more than in `Origin`, which the browser sends with these requests anyway.
 */
export const transformRequest = (url: string): RequestParameters => ({ url, referrerPolicy: "strict-origin" })
