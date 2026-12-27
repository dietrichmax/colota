/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { logger } from "./logger"

const MAX_FRAMES = 5

type Tracker = {
  enablePromiseRejectionTracker?: (options: {
    allRejections: boolean
    onUnhandled: (id: number, reason: unknown) => void
  }) => void
}

/**
 * A native error keeps only its code, because its message can carry a host or a server's text.
 * One thrown before its method answered has no code but a cause that names the Java class.
 */
export function describeRejection(reason: unknown): string {
  if (!(reason instanceof Error)) return typeof reason
  const { code: ownCode, cause } = reason as { code?: string; cause?: { name?: string } }
  const code = ownCode ?? cause?.name
  const what = code ? `${reason.name} ${code}` : `${reason.name}: ${reason.message.replace(/\w+:\/\/\S+/g, "<url>")}`
  const frames = (reason.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line))
  return [what, ...frames.slice(0, MAX_FRAMES).map((line) => line.trim())].join(" ")
}

/** React Native reports a rejection nothing caught only in development. */
export function logUnhandledRejections(): void {
  if (__DEV__) return
  const hermes = (globalThis as { HermesInternal?: Tracker }).HermesInternal
  hermes?.enablePromiseRejectionTracker?.({
    allRejections: true,
    onUnhandled: (_id, reason) => logger.error("[Promise] Unhandled rejection:", describeRejection(reason))
  })
}
