/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre } from "maplibre-gl"

/** Why a map shows nothing, not even the trips: its style failed or is on its way again after that. */
export type MapProblem = "failed" | "retrying" | null

/**
 * Reports each change of the map's problem. MapLibre has one error for everything, so only one while a style loads
 * counts: missing tiles leave the trips on the map.
 */
export function watchStyle(map: Pick<MapLibre, "on">, onChange: (problem: MapProblem) => void) {
  let loading = true
  let failed = false
  map.on("styledataloading", () => {
    loading = true
    if (failed) onChange("retrying")
  })
  map.on("style.load", () => {
    loading = failed = false
    onChange(null)
  })
  map.on("error", ({ error }) => {
    // MapLibre logs an error only while nothing listens for it.
    console.error(error)
    if (!loading) return
    failed = true
    onChange("failed")
  })
}
