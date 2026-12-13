/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { failure } from "../errors.ts"

/** Runs up to `parallel` tasks at once, lets `waiting` more wait and refuses the rest. */
export function createQueue(parallel: number, waiting: number) {
  const next: (() => void)[] = []
  let running = 0

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (running < parallel) running++
    else if (next.length < waiting) await new Promise<void>((resolve) => next.push(resolve))
    else throw failure(429, "Too many requests at once", 1)

    try {
      return await task()
    } finally {
      // The next task takes over this place.
      const start = next.shift()
      if (start) start()
      else running--
    }
  }
}
