/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import NativeLocationService from "../services/NativeLocationService"
import { logger } from "../utils/logger"

/** `down` shows only the header, `half` covers the lower part of the map and `up` all of it. */
export type SheetPosition = "down" | "half" | "up"

export type SheetHeights = Record<SheetPosition, number>

const HALF = 0.5

export function sheetHeights(room: number, header: number): SheetHeights {
  const down = Math.min(header, room)
  return { down, half: Math.max(down, Math.round(room * HALF)), up: room }
}

/** Where a press on the handle moves the sheet, so every position can be reached without dragging. */
export const NEXT_POSITION: Record<SheetPosition, SheetPosition> = { down: "half", half: "up", up: "down" }

const UPWARDS: SheetPosition[] = ["down", "half", "up"]
const DOWNWARDS = [...UPWARDS].reverse()

// Dp per millisecond. A faster release is a flick.
const FLICK = 0.4

/** The position a released sheet moves to: the nearest one, or the next one in the direction of a flick. */
export function settle(height: number, heights: SheetHeights, upwardSpeed: number): SheetPosition {
  if (upwardSpeed > FLICK) return UPWARDS.find((position) => heights[position] > height) ?? "up"
  if (upwardSpeed < -FLICK) return DOWNWARDS.find((position) => heights[position] < height) ?? "down"
  const away = (position: SheetPosition) => Math.abs(heights[position] - height)
  return UPWARDS.reduce((nearest, position) => (away(position) < away(nearest) ? position : nearest))
}

/** State of a `MapSheet`. The screen holds it because its map needs `covered`. `settingKey` stores the position. */
export function useMapSheet(settingKey: string) {
  const [known, setPosition] = useState<SheetPosition | null>(null)
  const position = known ?? "half"
  const [room, setRoom] = useState(0)
  const [header, setHeader] = useState(0)
  const heights = useMemo(() => sheetHeights(room, header), [room, header])
  // `up` counts as `half`, so the map is already fitted when the sheet comes back down.
  const covered = heights[position === "up" ? "half" : position]

  useEffect(() => {
    NativeLocationService.getSetting(settingKey)
      .catch((err) => {
        logger.warn("[useMapSheet] Failed to read the sheet's position:", err)
        return null
      })
      .then((stored) => setPosition((now) => now ?? (stored === "up" ? "up" : "half")))
  }, [settingKey])

  /** For moves by the user, the only ones that are stored. */
  const move = useCallback(
    (next: SheetPosition) => {
      setPosition(next)
      if (next === "down") return
      NativeLocationService.saveSetting(settingKey, next).catch((err) =>
        logger.warn("[useMapSheet] Failed to store the sheet's position:", err)
      )
    },
    [settingKey]
  )

  return { position, setPosition, move, ready: room > 0 && known !== null, setRoom, heights, setHeader, covered }
}
