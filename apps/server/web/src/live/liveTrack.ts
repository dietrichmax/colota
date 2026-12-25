/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { segmentTrips } from "../../../../../packages/shared/src/trips.ts"
import type { Point } from "../history/points.ts"
import { trackPoint, type TripEntry } from "../history/timeline.ts"

/** The trips in the shared points, which come in time order, so no line crosses a gap nobody recorded. */
export const liveTrack = (points: Point[]): TripEntry[] =>
  segmentTrips(points.map(trackPoint)).map((trip) => ({ kind: "trip", trip }))
