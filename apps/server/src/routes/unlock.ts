/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { failure } from "../errors.ts"
import { readCookie, SESSION_COOKIE } from "../http/cookies.ts"
import { bytes, idParams } from "../http/schemas.ts"
import { countSessionRead, countUnlockPoll } from "../http/limits.ts"
import {
  answerUnlockRequest,
  openUnlockRequest,
  readUnlockRequest,
  unlockRequestFor
} from "../accounts/unlockRequests.ts"

/**
 * A browser shows a QR code and waits; a phone of the same user sends it the seed sealed under the code's one-time key,
 * which the server never sees, so it passes the seed on without being able to open it.
 */
export function unlockRoutes(app: FastifyInstance, pool: Pool) {
  app.post(
    "/api/unlock-request",
    { schema: { body: { type: "object", additionalProperties: false, properties: {} } } },
    async (request, reply) => {
      await countSessionRead(pool, request.user.id)
      const session = readCookie(request, SESSION_COOKIE)!
      const opened = await openUnlockRequest(pool, request.user, session)
      return reply.code(201).send(opened)
    }
  )

  app.get<{ Params: { id: string } }>(
    "/api/unlock-request/:id",
    { schema: { params: idParams } },
    async (request, reply) => {
      await countUnlockPoll(pool, request.user.id)
      const session = readCookie(request, SESSION_COOKIE)!
      const state = await readUnlockRequest(pool, request.user, session, request.params.id)
      if (state.kind === "none") throw failure(404, "No QR code is waiting")
      if (state.kind === "waiting") return reply.code(204).send()
      return { sealed: state.sealed }
    }
  )

  app.get<{ Params: { id: string } }>(
    "/v1/unlock-requests/:id",
    { config: { device: "read" }, schema: { params: idParams } },
    async ({ device, params }) => {
      const found = await unlockRequestFor(pool, device, params.id)
      if (!found) throw failure(404, "This QR code is not waiting for this account")
      return found
    }
  )

  app.post<{ Params: { id: string }; Body: { sealed: string } }>(
    "/v1/unlock-requests/:id",
    {
      config: { device: "upload" },
      schema: {
        params: idParams,
        body: { type: "object", required: ["sealed"], additionalProperties: false, properties: { sealed: bytes(60) } }
      }
    },
    async ({ device, params, body }, reply) => {
      if (!(await answerUnlockRequest(pool, device, params.id, Buffer.from(body.sealed, "base64")))) {
        throw failure(404, "This QR code is not waiting for this account")
      }
      return reply.code(204).send()
    }
  )
}
