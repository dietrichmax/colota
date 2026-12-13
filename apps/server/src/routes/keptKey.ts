/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance, FastifyRequest } from "fastify"
import type { Pool } from "pg"
import { failure } from "../errors.ts"
import { readCookie, SESSION_COOKIE } from "../http/cookies.ts"
import { forgetKeptKey, readKeptKey, storeKeptKey } from "../accounts/keptKey.ts"
import { countSessionRead } from "../http/limits.ts"

const sessionOf = (request: FastifyRequest) => readCookie(request, SESSION_COOKIE)!

/**
 * A browser that keeps its history unlocked stores the seed here, sealed by a key that never leaves the
 * browser, so the server can end it but never open it.
 */
export function keptKeyRoutes(app: FastifyInstance, pool: Pool) {
  app.put<{ Body: { keptKey: string } }>(
    "/api/session/kept-key",
    {
      schema: {
        body: {
          type: "object",
          required: ["keptKey"],
          additionalProperties: false,
          properties: { keptKey: { type: "string", pattern: "^[A-Za-z0-9+/]{80}$" } }
        }
      }
    },
    async (request, reply) => {
      await countSessionRead(pool, request.user.id)
      await storeKeptKey(pool, request.user, sessionOf(request), Buffer.from(request.body.keptKey, "base64"))
      return reply.code(204).send()
    }
  )

  app.get("/api/session/kept-key", async (request) => {
    await countSessionRead(pool, request.user.id)
    const keptKey = await readKeptKey(pool, request.user, sessionOf(request))
    if (!keptKey) throw failure(404, "This browser doesn't keep the history unlocked")
    return { keptKey }
  })

  app.delete("/api/session/kept-key", async (request, reply) => {
    await forgetKeptKey(pool, request.user, sessionOf(request))
    return reply.code(204).send()
  })
}
