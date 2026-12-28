/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { RequestError } from "../api/request.ts"

/** Resolves after `seconds`, or rejects with the signal's reason once it aborts. */
export const wait = (seconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const timer = setTimeout(resolve, seconds * 1000)
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener("abort", stop, { once: true })
  })

/** Calls again after each 429, once `onLimit` waited out its Retry-After. */
export async function retryOnLimit<T>(call: () => Promise<T>, onLimit: (seconds: number) => Promise<void>): Promise<T> {
  for (;;) {
    try {
      return await call()
    } catch (error) {
      if (!(error instanceof RequestError) || error.retryAfterSeconds === null) throw error
      await onLimit(error.retryAfterSeconds)
    }
  }
}
