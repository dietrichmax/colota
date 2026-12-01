/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export type Failure = Error & { statusCode?: number; retryAfter?: number }

/** An error that the client gets to see. `retryAfter` is in seconds. */
export function failure(statusCode: number, message: string, retryAfter?: number): Failure {
  return Object.assign(new Error(message), { statusCode, retryAfter })
}
