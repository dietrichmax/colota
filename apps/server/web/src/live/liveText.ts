/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { ago } from "../components/dates.ts"

/** How old the last point is, in the viewer's words: a phone that stopped sending shows here first. */
export const updatedText = (lastAt: number | null, now: number) =>
  lastAt === null ? "No location yet" : `Updated ${ago(new Date(lastAt * 1000).toISOString(), now)}`

/** When the link ends, with the weekday once that is not today. */
export function endTime(endsAt: string, now: number): string {
  const end = new Date(endsAt)
  const time = end.toLocaleTimeString(undefined, { timeStyle: "short" })
  const sameDay = end.toDateString() === new Date(now).toDateString()
  return sameDay ? time : `${end.toLocaleDateString(undefined, { weekday: "short" })} ${time}`
}

export const untilText = (endsAt: string, now: number) => `Shared until ${endTime(endsAt, now)}`
