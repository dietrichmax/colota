/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { deleteDays, storeBatch } from "../blocks.ts"
import { removeDevice } from "../devices.ts"
import { failure } from "../errors.ts"
import { accountOf, allowReading, readAccount, readDays } from "../history.ts"
import { readCard, registerAccount } from "../keys.ts"
import { base64 } from "../http/schemas.ts"
import { switchPhone } from "../switch.ts"

/** The routes a paired phone calls with its device token. */
export function phoneRoutes(app: FastifyInstance, pool: Pool, userLimit: number | undefined) {
  app.post<{ Body: { card: string } }>(
    "/v1/account",
    {
      config: { device: "upload" },
      schema: {
        body: {
          type: "object",
          required: ["card"],
          // Refuses unknown fields instead of dropping them, so a newer app can't lose data silently.
          additionalProperties: { not: {} },
          properties: { card: { ...base64, maxLength: 8192 } }
        }
      }
    },
    async ({ device, body }, reply) => {
      const bytes = Buffer.from(body.card, "base64")
      const card = readCard(bytes)
      // Later generations come with a phone switch.
      if (!card || card.generation !== 1) throw failure(400, "This card is not valid")
      const result = await registerAccount(pool, device, bytes, card)
      return reply.code(result === "registered" ? 201 : 200).send()
    }
  )

  app.post<{ Body: { keyCopies?: string[]; blocks?: string[] } }>(
    "/v1/batches",
    {
      config: { device: "upload" },
      bodyLimit: 4 * 1024 * 1024,
      schema: {
        body: {
          type: "object",
          additionalProperties: { not: {} },
          properties: {
            keyCopies: { type: "array", maxItems: 200, items: { ...base64, maxLength: 4096 } },
            blocks: { type: "array", maxItems: 100, items: base64 }
          }
        }
      }
    },
    async ({ device, body }) => {
      const decode = (items: string[] = []) => items.map((item) => Buffer.from(item, "base64"))
      return storeBatch(pool, device, decode(body.keyCopies), decode(body.blocks), userLimit)
    }
  )

  app.post<{ Body: { request: string } }>(
    "/v1/deletions",
    {
      config: { device: "upload" },
      schema: {
        body: {
          type: "object",
          required: ["request"],
          additionalProperties: { not: {} },
          properties: { request: { ...base64, maxLength: 1024 } }
        }
      }
    },
    ({ device, body }) => deleteDays(pool, device, Buffer.from(body.request, "base64"))
  )

  app.post<{ Body: { card: string; adoptions: string[] } }>(
    "/v1/account/switch",
    {
      config: { device: "upload" },
      bodyLimit: 4 * 1024 * 1024,
      schema: {
        body: {
          type: "object",
          required: ["card", "adoptions"],
          additionalProperties: { not: {} },
          properties: { card: { ...base64, maxLength: 8192 }, adoptions: { type: "array", items: base64 } }
        }
      }
    },
    async ({ device, body }, reply) => {
      const bytes = Buffer.from(body.card, "base64")
      const card = readCard(bytes)
      if (!card) throw failure(400, "This card is not valid")
      const adoptions = body.adoptions.map((adoption) => Buffer.from(adoption, "base64"))
      const result = await switchPhone(pool, device, bytes, card, adoptions)
      return reply.code(result === "switched" ? 201 : 200).send()
    }
  )

  app.post<{ Body: { request: string } }>(
    "/v1/account/read",
    {
      config: { device: "read" },
      schema: {
        body: {
          type: "object",
          required: ["request"],
          additionalProperties: { not: {} },
          properties: { request: { ...base64, maxLength: 1024 } }
        }
      }
    },
    async ({ device, body }, reply) => {
      await allowReading(pool, device, Buffer.from(body.request, "base64"))
      return reply.code(204).send()
    }
  )

  app.get("/v1/account", { config: { device: "read" } }, ({ device }) => readAccount(pool, device))

  app.get<{ Querystring: { from: number; to: number; blocks?: boolean } }>(
    "/v1/days",
    {
      config: { device: "read" },
      schema: {
        querystring: {
          type: "object",
          required: ["from", "to"],
          additionalProperties: { not: {} },
          properties: {
            from: { type: "integer", minimum: 0, maximum: 2147483647 },
            to: { type: "integer", minimum: 0, maximum: 2147483647 },
            blocks: { type: "boolean" }
          }
        }
      }
    },
    async ({ device, query }) => {
      if (query.from > query.to) throw failure(400, "This range of days is not valid")
      return readDays(pool, device, query.from, query.to, query.blocks ?? false)
    }
  )

  app.delete("/v1/device", { config: { device: "upload" } }, async ({ device }, reply) => {
    await removeDevice(pool, device.householdId, device.userId, device.id)
    return reply.code(204).send()
  })

  app.get("/v1/device", { config: { device: "read" } }, async ({ device }) => ({
    id: device.id,
    name: device.name,
    account: await accountOf(pool, device)
  }))
}
