/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type RequestParameters, setTrustedTypesPolicy, setWorkerUrl, type StyleSpecification } from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"
import { type MapLayer, type MapSource, readMap } from "../../../api.ts"
import { mapPolicy } from "../../../utils/trustedTypes.ts"
import type { Credit } from "./credits.ts"

setTrustedTypesPolicy(mapPolicy)
setWorkerUrl(workerUrl)

const NO_MAPS: MapSource = { map: null, layers: [] }
const tag = document.querySelector<HTMLMetaElement>('meta[name="colota-map"]')
// The server writes the admins' maps into the page, under the CSP that allows them. Vite's dev server sends neither,
// so there the map asks the API.
const { map: basemap, layers }: MapSource = tag
  ? JSON.parse(tag.content)
  : import.meta.env.DEV
    ? await readMap().catch(() => NO_MAPS)
    : NO_MAPS

// The tiles load from here in the browser, so the Colota server never learns which areas are looked at. Without an
// admin's map, copies of the app's MAP_STYLE_URL_* and FALLBACK_ATTRIBUTION_LINKS.
const STYLES = basemap
  ? { light: basemap.style, dark: basemap.dark ?? basemap.style }
  : { light: "https://maps.mxd.codes/styles/bright/style.json", dark: "https://maps.mxd.codes/styles/dark/style.json" }
const DEFAULT_CREDITS: Credit[] = [
  { url: "https://www.openstreetmap.org/copyright", label: "© OpenStreetMap contributors" },
  { url: "https://openmaptiles.org", label: "© OpenMapTiles" },
  { url: "https://openfreemap.org", label: "OpenFreeMap" },
  { url: "https://maps.mxd.codes", label: "maps.mxd.codes" }
]

/** The fixed credits of the map that shows, null where an admin left them to its style. */
export function typedCredits(layer: MapLayer | null): Credit[] | null {
  const shown = layer ?? basemap
  if (!shown) return DEFAULT_CREDITS
  return shown.attribution ? [{ label: shown.attribution }] : null
}

export const DARK = matchMedia("(prefers-color-scheme: dark)")
export const BASEMAP_HOST = new URL(STYLES.light).host
export const LAYERS = layers

// Without `glyphs`, MapLibre draws the stays' numbers and names in the browser's own font.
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

/** A colour token as the page has it now, for layers, which take no CSS variables. */
export const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
