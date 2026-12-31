/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { DEFAULT_GAP_SECONDS, haversine } from "../../../../../packages/shared/src/trips.ts"
import { type Point, zoneOf } from "../history/points.ts"
import type { LatLon } from "../history/thin.ts"
import { trackPoint } from "../history/timeline.ts"
import { offsetAt } from "./photosByEntry.ts"

/** Two points this close say where the user was between them, however far apart in time they are. */
const SAME_PLACE_METERS = 200

/**
 * How many seconds after the photo each point was recorded. Without the photo's `offset` both are compared on the local
 * clock. Every zone's offset is a whole number of quarter hours, so all points of a quarter hour share it.
 */
function secondsAfter({ takenAt, offset }: { takenAt: number; offset: number | null }) {
  if (offset !== null) return ({ at }: Point) => at + offset - takenAt
  const offsets = new Map<string, number>()
  return (point: Point) => {
    const key = `${point.zoneName}/${Math.floor(point.at / 900)}`
    const known = offsets.get(key) ?? offsetAt(point.at, zoneOf(point))
    offsets.set(key, known)
    return point.at + known - takenAt
  }
}

/**
 * Where the user was when a photo was taken: at the nearest of the two points around that time. Null when these are
 * further apart than a trip's points may be, unless both lie at the same place.
 */
export function whereTaken(points: readonly Point[], photo: { takenAt: number; offset: number | null }): LatLon | null {
  const after = secondsAfter(photo)
  let [last, next]: ({ point: Point; seconds: number } | null)[] = [null, null]
  for (const point of points) {
    const seconds = after(point)
    if (seconds <= 0 && (!last || seconds >= last.seconds)) last = { point, seconds }
    if (seconds >= 0 && (!next || seconds < next.seconds)) next = { point, seconds }
  }
  if (!last || !next) return null
  const [from, to] = [trackPoint(last.point), trackPoint(next.point)]
  const known =
    next.seconds - last.seconds <= DEFAULT_GAP_SECONDS ||
    haversine(from.latitude, from.longitude, to.latitude, to.longitude) <= SAME_PLACE_METERS
  if (!known) return null
  const { latitude, longitude } = -last.seconds <= next.seconds ? from : to
  return { latitude, longitude }
}
