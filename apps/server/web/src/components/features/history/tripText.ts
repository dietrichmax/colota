/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Stay, TripEntry } from "../../../history/timeline.ts"
import { distance, duration, endOf, startOf, stayTitle } from "./entryText.ts"

/** A speed in m/s as whole km/h, since the web UI is metric. */
export const speed = (metersPerSecond: number) => `${Math.round(metersPerSecond * 3.6).toLocaleString()} km/h`

/** Over the whole time of the trip, stops included, as the app's Trip detail counts it. */
export const averageSpeed = ({ trip }: TripEntry) =>
  trip.endTime > trip.startTime ? trip.distance / (trip.endTime - trip.startTime) : 0

/** "Trip 2 · Home to Office", naming only the stays the trip has on either side. */
export function tripTitle({ trip }: TripEntry, from: Stay | null, to: Stay | null): string {
  const title = `Trip ${trip.index}`
  if (from && to) return `${title} · ${stayTitle(from)} to ${stayTitle(to)}`
  if (from) return `${title} · from ${stayTitle(from)}`
  if (to) return `${title} · to ${stayTitle(to)}`
  return title
}

/** "07:58–08:31 · 24.6 km · 33 min · avg 45 km/h" */
export const tripLine = (entry: TripEntry) =>
  `${startOf(entry)}–${endOf(entry)} · ${distance(entry.trip.distance)} · ${duration(entry.trip.endTime - entry.trip.startTime)} · avg ${speed(averageSpeed(entry))}`
