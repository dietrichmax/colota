/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** Seconds until `total` at the pace since `start`, or null while that pace says too little. */
export function secondsLeft(start: { at: number; done: number }, done: number, total: number, now: number) {
  const seconds = (now - start.at) / 1000
  const pace = (done - start.done) / seconds
  return seconds < 15 || pace <= 0 ? null : (total - done) / pace
}

export function timeLeftText(seconds: number): string {
  if (seconds < 60) return "Less than a minute left."
  if (seconds < 90 * 60) return `About ${Math.ceil(seconds / 60)} min left.`
  return `About ${Math.round(seconds / 3600)} h left.`
}
