/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { CSSProperties } from "react"

/** Where the sheet over a phone's map stands: only its handle and the figures, over half of the map or over all of it. */
export type SheetPosition = "down" | "half" | "up"

const DOWN_PX = 92
const HALF_PERCENT = 58

export const SHEET_HEIGHT: Record<SheetPosition, string> = {
  down: `${DOWN_PX}px`,
  half: `${HALF_PERCENT}%`,
  up: "100%"
}

/** The same in pixels, for a map this high. */
export const sheetHeight = (position: SheetPosition, room: number) =>
  position === "down" ? DOWN_PX : position === "half" ? (room * HALF_PERCENT) / 100 : room

/** What a press on the handle opens, so all three can be reached without a drag. */
export const NEXT_POSITION: Record<SheetPosition, SheetPosition> = { down: "half", half: "up", up: "down" }

// Pixels per millisecond from which letting go counts as a flick.
const FLICK = 0.4

/** Where a sheet let go at this height stays: the nearest position, or the next one in the direction of a flick. */
export function settle(height: number, room: number, speed: number): SheetPosition {
  const positions: SheetPosition[] = ["down", "half", "up"]
  if (speed > FLICK) return positions.find((position) => sheetHeight(position, room) > height) ?? "up"
  if (speed < -FLICK) return positions.findLast((position) => sheetHeight(position, room) < height) ?? "down"
  const away = (position: SheetPosition) => Math.abs(sheetHeight(position, room) - height)
  return positions.reduce((nearest, position) => (away(position) < away(nearest) ? position : nearest))
}

/**
 * What stays free above and below what a map this high is fitted to: an edge, and under it the sheet. One pulled up
 * counts as half open, since it goes down for the map. A low window has less of an edge, or MapLibre would find no room
 * and not move at all.
 */
export function clearOf(position: SheetPosition | null, room: number, edge: number) {
  const covered = position ? sheetHeight(position === "up" ? "half" : position, room) : 0
  const clear = Math.min(edge, (room - covered) / 4)
  return { top: clear, bottom: covered + clear }
}

/** For the map under the sheet: out of reach once covered, else what lies over it stays clear by `--covered`. */
export const underSheet = (position: SheetPosition | null | undefined) => ({
  inert: position === "up",
  style: position ? ({ "--covered": SHEET_HEIGHT[position] } as CSSProperties) : undefined
})
