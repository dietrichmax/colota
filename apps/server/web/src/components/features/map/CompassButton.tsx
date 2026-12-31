/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre } from "maplibre-gl"
import { useEffect, useState } from "react"
import { MAP_ANIMATION_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { NeedleIcon } from "../../ui/icons.tsx"

// A smaller turn or tilt is hard to see.
const MIN_DEGREES = 3

// Stays this long on a level map, so the second click of a double click doesn't land on the map.
const LEAVE_MS = 500

/** Turns the map north and lays it flat; only there while it is turned or tilted. */
export function CompassButton({ map }: { map: MapLibre }) {
  const [{ bearing, pitch }, setView] = useState({ bearing: 0, pitch: 0 })
  const [shown, setShown] = useState(false)
  const level = Math.abs(bearing) <= MIN_DEGREES && pitch <= MIN_DEGREES

  useEffect(() => {
    const moved = () => setView({ bearing: map.getBearing(), pitch: map.getPitch() })
    // The map can open tilted.
    moved()
    map.on("rotate", moved)
    map.on("pitch", moved)
    return () => {
      map.off("rotate", moved)
      map.off("pitch", moved)
    }
  }, [map])

  useEffect(() => {
    if (!level) return setShown(true)
    const leave = setTimeout(() => setShown(false), LEAVE_MS)
    return () => clearTimeout(leave)
  }, [level])

  if (!shown) return null

  function reset() {
    // The button leaves with the turn, so the focus moves to the map.
    map.getCanvas().focus({ preventScroll: true })
    // A drag let go over a button counts as going on and would end the turn at once.
    map.stop().resetNorthPitch({ duration: MAP_ANIMATION_DURATION_MS })
  }

  return (
    <IconButton label="Reset map rotation and tilt" onClick={reset}>
      <span
        className="day-map-needle"
        style={{ transform: `scaleY(${Math.cos((pitch * Math.PI) / 180)}) rotate(${-bearing}deg)` }}
      >
        <NeedleIcon />
      </span>
    </IconButton>
  )
}
