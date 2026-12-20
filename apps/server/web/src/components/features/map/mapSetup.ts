/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { setTrustedTypesPolicy, setWorkerUrl } from "maplibre-gl"
import "maplibre-gl/dist/maplibre-gl.css"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"
import { type MapSource, readMap } from "../../../api.ts"
import { mapPolicy } from "../../../utils/trustedTypes.ts"

setTrustedTypesPolicy(mapPolicy)
setWorkerUrl(workerUrl)

const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content
const tagged = meta("colota-map-style")
// The server writes an admin's street map into the page, under the CSP it allows. Vite's dev server sends neither, so
// there the map asks the API.
const source: MapSource | null = tagged
  ? { style: tagged, dark: meta("colota-map-style-dark") ?? null, attribution: meta("colota-map-attribution") ?? "" }
  : import.meta.env.DEV
    ? await readMap().catch(() => null)
    : null

// The tiles load from here in the browser, so the Colota server never learns which areas are looked at. Without an
// admin's map, copies of the app's MAP_STYLE_URL_* and FALLBACK_ATTRIBUTION_LINKS.
const STYLES = source
  ? { light: source.style, dark: source.dark ?? source.style }
  : { light: "https://maps.mxd.codes/styles/bright/style.json", dark: "https://maps.mxd.codes/styles/dark/style.json" }
export const CREDITS: { url?: string; label: string }[] = source
  ? [{ label: source.attribution }]
  : [
      { url: "https://www.openstreetmap.org/copyright", label: "© OpenStreetMap contributors" },
      { url: "https://openmaptiles.org", label: "© OpenMapTiles" },
      { url: "https://openfreemap.org", label: "OpenFreeMap" },
      { url: "https://maps.mxd.codes", label: "maps.mxd.codes" }
    ]
export const DARK = matchMedia("(prefers-color-scheme: dark)")
export const styleUrl = () => (DARK.matches ? STYLES.dark : STYLES.light)

/** A colour token as the page has it now, for layers, which take no CSS variables. */
export const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
