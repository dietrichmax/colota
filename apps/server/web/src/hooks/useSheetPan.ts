/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre } from "maplibre-gl"
import { type RefObject, useEffect } from "react"
import { MAP_ANIMATION_DURATION_MS } from "../../../../../packages/shared/src/map.ts"
import { paddingOver } from "../components/features/map/mapSetup.ts"
import type { SheetPosition } from "../components/ui/sheetPosition.ts"

/** Moves the map with the sheet over it and with its own height, so the middle of what shows stays the middle. */
export function useSheetPan(map: RefObject<MapLibre | null>, sheet: SheetPosition | null | undefined) {
  useEffect(() => {
    if (sheet === undefined) return
    const current = map.current!
    const follow = (duration: number) => current.easeTo({ padding: paddingOver(current, sheet), duration })
    const resized = () => follow(0)
    follow(MAP_ANIMATION_DURATION_MS)
    current.on("resize", resized)
    return () => void current.off("resize", resized)
  }, [map, sheet])
}
