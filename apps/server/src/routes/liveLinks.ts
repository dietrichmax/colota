/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { failure } from "../errors.ts"
import { base64 } from "../http/schemas.ts"
import { countLiveRead, countSessionRead } from "../http/limits.ts"
import {
  createLiveLink,
  endLiveLink,
  LIVE_HOURS,
  readLive,
  storeLiveBlocks,
  userLiveLinks
} from "../liveLinks/liveLinks.ts"
import { PHONE_BODY_BYTES } from "./phone.ts"

// Canonical base64url of 16 bytes, as the link spells it, so one link has one ID.
const linkParams = { type: "object", properties: { id: { type: "string", pattern: "^[A-Za-z0-9_-]{21}[AQgw]$" } } }
const linkOf = (text: string) => Buffer.from(text, "base64url")

/** Links that show a phone's points to whoever holds them, created and fed by the phone, read without an account. */
export function liveLinkRoutes(app: FastifyInstance, pool: Pool) {
  app.post<{ Body: { hours: number } }>(
    "/v1/live-links",
    {
      config: { device: "upload" },
      schema: {
        body: {
          type: "object",
          required: ["hours"],
          additionalProperties: { not: {} },
          properties: { hours: { enum: LIVE_HOURS } }
        }
      }
    },
    async ({ device, body }, reply) => {
      const created = await createLiveLink(pool, device, body.hours)
      if (!created) throw failure(409, "As many live links run as allowed")
      return reply.code(201).send(created)
    }
  )

  app.post<{ Params: { id: string }; Body: { blocks?: string[] } }>(
    "/v1/live-links/:id/blocks",
    {
      config: { device: "upload" },
      bodyLimit: PHONE_BODY_BYTES,
      schema: {
        params: linkParams,
        body: {
          type: "object",
          additionalProperties: { not: {} },
          properties: { blocks: { type: "array", maxItems: 100, items: base64 } }
        }
      }
    },
    ({ device, params, body }) => {
      const blocks = (body.blocks ?? []).map((block) => Buffer.from(block, "base64"))
      return storeLiveBlocks(pool, device, linkOf(params.id), blocks)
    }
  )

  app.delete<{ Params: { id: string } }>(
    "/v1/live-links/:id",
    { config: { device: "upload" }, schema: { params: linkParams } },
    async ({ device, params }, reply) => {
      const owner = { householdId: device.householdId, userId: device.userId, deviceId: device.id }
      if (!(await endLiveLink(pool, owner, linkOf(params.id)))) throw failure(404, "No live link of this phone's")
      return reply.code(204).send()
    }
  )

  app.get("/api/live-links", async ({ user }) => {
    await countSessionRead(pool, user.id)
    return userLiveLinks(pool, user)
  })

  app.delete<{ Params: { id: string } }>(
    "/api/live-links/:id",
    { schema: { params: linkParams } },
    async ({ user, params }, reply) => {
      await countSessionRead(pool, user.id)
      const owner = { householdId: user.householdId, userId: user.id }
      if (!(await endLiveLink(pool, owner, linkOf(params.id)))) throw failure(404, "No such live link")
      return reply.code(204).send()
    }
  )

  app.get<{ Params: { id: string }; Querystring: { after?: number } }>(
    "/api/live/:id",
    {
      config: { public: true },
      // Before the ID is checked, so guessing counts too.
      onRequest: async (request) => {
        await countLiveRead(pool, request.ip)
      },
      schema: {
        params: linkParams,
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: { after: { type: "integer", minimum: 0, maximum: 2147483647 } }
        }
      }
    },
    async ({ params, query }) => {
      const view = await readLive(pool, linkOf(params.id), query.after ?? 0)
      if (!view) throw failure(404, "No running live link")
      return view
    }
  )
}
