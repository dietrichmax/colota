/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

type Failure = { status: number | null; retryAfterSeconds: number | null; at: number }

/** Names the status and the time, so the request can be found in the server log, or how long a limit lasts. */
export function failureText({ status, retryAfterSeconds, at }: Failure): string {
  const time = new Date(at).toLocaleTimeString(undefined, { timeStyle: "short" })
  if (status === null) return `The server couldn't be reached at ${time}. Check your connection and try again.`
  if (retryAfterSeconds !== null) {
    const minutes = Math.ceil(retryAfterSeconds / 60)
    const wait = minutes <= 1 ? "a minute" : `${minutes} minutes`
    return `This browser read your history too often. Try again in ${wait}.`
  }
  return `The server answered with an error (${status}) at ${time}. Try again in a moment, or look at the server log if it keeps happening.`
}
