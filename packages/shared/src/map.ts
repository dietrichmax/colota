/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export const MAP_FLY_DURATION_MS = 700
export const MAP_ANIMATION_DURATION_MS = 400

/** The map without a style of the user's or admin's. */
export const MAP_STYLE_URL_LIGHT = "https://maps.mxd.codes/styles/bright/style.json"
export const MAP_STYLE_URL_DARK = "https://maps.mxd.codes/styles/dark/style.json"
/** The heights Colota Server's maps draw hillshade and 3D terrain from. */
export const MAP_ELEVATION_URL = "https://maps.mxd.codes/mapterhorn/{z}/{x}/{y}.webp"
/** What the licences of that map's data (OSM ODbL, OpenMapTiles CC-BY) ask to show, and who hosts it. */
export const MAP_CREDITS = [
  { url: "https://www.openstreetmap.org/copyright", label: "© OpenStreetMap contributors" },
  { url: "https://openmaptiles.org", label: "© OpenMapTiles" },
  { url: "https://openfreemap.org", label: "OpenFreeMap" },
  { url: "https://maps.mxd.codes", label: "maps.mxd.codes" }
]
