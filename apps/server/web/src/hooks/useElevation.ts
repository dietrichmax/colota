/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre } from "maplibre-gl"
import { type RefObject, useRef, useState } from "react"
import { MAP_ANIMATION_DURATION_MS } from "../../../../../packages/shared/src/map.ts"
import type { Credit } from "../components/features/map/credits.ts"
import {
  addElevation,
  type ElevationKind,
  showElevation,
  type Shown,
  watchElevation
} from "../components/features/map/elevation.ts"
import { ELEVATION_OFFERED } from "../components/features/map/mapSetup.ts"
import { isOnMap, keepOnMap } from "../components/features/map/pickedLayer.ts"

export type ElevationSwitch = { on: boolean; failed: boolean; onSwitch: (on: boolean) => void }

const CREDITS: Credit[] = [{ label: "© Mapterhorn", url: "https://mapterhorn.com/attribution" }]
const TILT = 45

const tilt = (map: MapLibre, on: boolean) =>
  void map.easeTo({ pitch: on ? TILT : 0, duration: MAP_ANIMATION_DURATION_MS })

/** Hillshade and 3D terrain on the map given to `watch`, as they were last in this browser, with their switches. */
export function useElevation(map: RefObject<MapLibre | null>, switchable = true) {
  const offered = switchable && ELEVATION_OFFERED
  const [shown, setShown] = useState<Shown>(() => ({
    hillshade: offered && isOnMap("hillshade"),
    terrain: offered && isOnMap("terrain")
  }))
  const [failed, setFailed] = useState<Shown>({ hillshade: false, terrain: false })
  const latest = useRef(shown)

  function show(current: MapLibre, kind: ElevationKind, on: boolean) {
    latest.current = { ...latest.current, [kind]: on }
    setShown(latest.current)
    showElevation(current, latest.current)
  }

  function watch(created: MapLibre) {
    if (!offered) return
    if (latest.current.terrain) created.setPitch(TILT)
    created.on("style.load", () => addElevation(created, latest.current))
    watchElevation(created, (kind) => {
      if (!latest.current[kind]) return
      show(created, kind, false)
      setFailed((failed) => ({ ...failed, [kind]: true }))
      if (kind !== "terrain") return
      // Flattening at once would end a flight to a trip halfway.
      if (created.isMoving()) created.once("moveend", () => tilt(created, latest.current.terrain))
      else tilt(created, false)
    })
  }

  const switchOf = (kind: ElevationKind): ElevationSwitch => ({
    on: shown[kind],
    failed: failed[kind],
    onSwitch(on) {
      const current = map.current!
      keepOnMap(kind, on)
      setFailed((failed) => ({ ...failed, [kind]: false }))
      show(current, kind, on)
      if (kind === "terrain") tilt(current, on)
    }
  })

  return {
    elevation: offered ? { hillshade: switchOf("hillshade"), terrain: switchOf("terrain") } : undefined,
    credits: shown.hillshade || shown.terrain ? CREDITS : [],
    watch
  }
}
