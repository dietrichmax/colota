/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyRequest } from "fastify"
import type { Pool } from "pg"
import { checkPassword, isKnownBrowser } from "../accounts/accounts.ts"
import { failure } from "../errors.ts"
import { browserCookie, readCookie } from "./cookies.ts"
import {
  countAccountAttempt,
  countBrowserAttempt,
  countNetworkAttempt,
  giveBackBrowserAttempt,
  giveBackNetworkAttempt,
  loginSucceeded
} from "./limits.ts"
import { createQueue } from "./queue.ts"

// For everything that hashes a password. Two at once leave Node's four threads room for other work,
// such as new database connections.
const passwordQueue = createQueue(2, 20)

/** `giveBack` runs if the queue is full, because then nothing was checked. */
export async function inPasswordQueue<T>(task: () => Promise<T>, giveBack: () => Promise<void>): Promise<T> {
  let started = false
  try {
    return await passwordQueue(() => {
      started = true
      return task()
    })
  } catch (error) {
    if (!started) await giveBack()
    throw error
  }
}

/** Login's limits around a password check: a remembered browser has its own, and a right password clears them. */
export async function withLoginLimits<T>(
  pool: Pool,
  request: FastifyRequest,
  email: string,
  check: (knownBrowser?: string) => Promise<T>
): Promise<T> {
  const browser = readCookie(request, browserCookie(email))
  const known = browser !== undefined && (await isKnownBrowser(pool, browser, email)) ? browser : undefined

  // Comes before the queue, so a blocked browser or network can't fill it.
  if (known) await countBrowserAttempt(pool, known)
  else await countNetworkAttempt(pool, request.ip)
  const result = await inPasswordQueue(
    async () => {
      // Inside the queue, so a check it refuses doesn't use up an attempt.
      if (!known) await countAccountAttempt(pool, email, request.ip)
      return check(known)
    },
    () => (known ? giveBackBrowserAttempt(pool, known) : giveBackNetworkAttempt(pool, request.ip))
  )
  if (result && !known) await loginSucceeded(pool, email, request.ip)
  return result
}

/** The user's password again, for what a session alone must not do; the hash it matched, for `holdPassword`. */
export async function needPassword(pool: Pool, request: FastifyRequest, password: string): Promise<string> {
  const { user } = request
  const hash = await withLoginLimits(pool, request, user.email, () => checkPassword(pool, user, password))
  if (!hash) throw failure(403, "Wrong password")
  return hash
}
