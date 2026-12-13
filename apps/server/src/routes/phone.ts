/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { deleteDays, storeBatch } from "../history/blocks.ts"
import { removeDevice, storeStatus } from "../devices/devices.ts"
import { failure } from "../errors.ts"
import { ownerOf, readAccount, readDays } from "../history/history.ts"
import { type Registration, registerAccount } from "../accounts/keys.ts"
import { withLoginLimits } from "../http/loginLimits.ts"
import { base64, bytes, dayNumber, dayRange, loginKey } from "../http/schemas.ts"
import { verifyPassword } from "../accounts/passwords.ts"
import { switchPhone } from "../devices/switch.ts"
import { loginOf, readWrappedKey, storeWrappedKey } from "../accounts/wrappedKey.ts"

/** The largest body a phone sends: an upload. */
export const PHONE_BODY_BYTES = 4 * 1024 * 1024

/** The routes a paired phone calls with its device token. */
export function phoneRoutes(app: FastifyInstance, pool: Pool, userLimit: number | undefined) {
  app.post<{ Body: Registration }>(
    "/v1/account",
    {
      config: { device: "upload" },
      schema: {
        body: {
          type: "object",
          required: ["account", "device", "keyCheck"],
          // Refuses unknown fields instead of dropping them, so a newer app can't lose data silently.
          additionalProperties: { not: {} },
          properties: { account: bytes(16), device: bytes(16), keyCheck: bytes(32) }
        }
      }
    },
    async ({ device, body }, reply) => {
      const result = await registerAccount(pool, device, body)
      return reply.code(result === "registered" ? 201 : 200).send()
    }
  )

  app.post<{ Body: { blocks?: string[] } }>(
    "/v1/batches",
    {
      config: { device: "upload" },
      bodyLimit: PHONE_BODY_BYTES,
      schema: {
        body: {
          type: "object",
          additionalProperties: { not: {} },
          properties: { blocks: { type: "array", maxItems: 100, items: base64 } }
        }
      }
    },
    ({ device, body }) => {
      const blocks = (body.blocks ?? []).map((block) => Buffer.from(block, "base64"))
      return storeBatch(pool, device, blocks, userLimit)
    }
  )

  app.post<{ Body: { from: number; to: number } }>(
    "/v1/deletions",
    {
      config: { device: "upload" },
      schema: {
        body: {
          type: "object",
          required: ["from", "to"],
          additionalProperties: { not: {} },
          properties: { from: dayNumber, to: dayNumber }
        }
      }
    },
    ({ device, body }) => deleteDays(pool, device, body.from, body.to)
  )

  app.post<{ Body: { password: string; device: string } }>(
    "/v1/account/switch",
    {
      config: { device: "upload" },
      schema: {
        body: {
          type: "object",
          required: ["password", "device"],
          additionalProperties: { not: {} },
          properties: { password: loginKey, device: bytes(16) }
        }
      }
    },
    async (request, reply) => {
      const { device, body } = request
      const { email, passwordHash } = await loginOf(pool, device)
      const right = await withLoginLimits(pool, request, email, () => verifyPassword(body.password, passwordHash))
      if (!right) throw failure(403, "Wrong password")
      const result = await switchPhone(pool, device, Buffer.from(body.device, "base64"), passwordHash)
      return reply.code(result === "switched" ? 201 : 200).send()
    }
  )

  app.get("/v1/account", { config: { device: "read" } }, ({ device }) => readAccount(pool, device))

  app.get<{ Querystring: { from: number; to: number; blocks?: boolean } }>(
    "/v1/days",
    {
      config: { device: "read" },
      schema: { querystring: dayRange }
    },
    ({ device, query }) => readDays(pool, device, query.from, query.to, query.blocks ?? false, "all")
  )

  app.delete("/v1/device", { config: { device: "upload" } }, async ({ device }, reply) => {
    await removeDevice(pool, device.householdId, device.userId, device.id)
    return reply.code(204).send()
  })

  app.get("/v1/device", { config: { device: "read" } }, async ({ device }) => ({
    id: device.id,
    name: device.name,
    ...(await ownerOf(pool, device))
  }))

  app.put<{ Body: { status: string } }>(
    "/v1/device/status",
    {
      config: { device: "upload" },
      schema: {
        body: {
          type: "object",
          required: ["status"],
          additionalProperties: { not: {} },
          properties: { status: bytes(540) }
        }
      }
    },
    async ({ device, body }, reply) => {
      // Removed or replaced by a switch since its token was checked.
      if (!(await storeStatus(pool, device, Buffer.from(body.status, "base64")))) throw failure(401, "Unknown device")
      return reply.code(204).send()
    }
  )

  app.put<{ Body: { password: string; wrappedKey: string } }>(
    "/v1/account/wrapped-key",
    {
      config: { device: "upload" },
      schema: {
        body: {
          type: "object",
          required: ["password", "wrappedKey"],
          additionalProperties: { not: {} },
          // Unpadded base64 of exactly 60 bytes, so the browser never gets one it can't open.
          properties: { password: loginKey, wrappedKey: { type: "string", pattern: "^[A-Za-z0-9+/]{80}$" } }
        }
      }
    },
    async (request, reply) => {
      const { device, body } = request
      const { email, passwordHash } = await loginOf(pool, device)
      // The phone wraps with the password typed there, so a typo has to show now and not in the browser.
      const right = await withLoginLimits(pool, request, email, () => verifyPassword(body.password, passwordHash))
      if (!right) throw failure(403, "Wrong password")
      const result = await storeWrappedKey(pool, device, Buffer.from(body.wrappedKey, "base64"), passwordHash)
      if (result === "not recording") throw failure(403, "This device is not the account's recording phone")
      if (result === "password changed") throw failure(409, "The password changed meanwhile")
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { password: string } }>(
    "/v1/account/wrapped-key",
    {
      config: { device: "read" },
      schema: {
        body: {
          type: "object",
          required: ["password"],
          additionalProperties: { not: {} },
          properties: { password: loginKey }
        }
      }
    },
    async (request) => {
      const { device, body } = request
      const { email, passwordHash } = await loginOf(pool, device)
      // Whoever holds the wrapped seed can guess the password offline, so a token alone doesn't get it.
      const right = await withLoginLimits(pool, request, email, () => verifyPassword(body.password, passwordHash))
      if (!right) throw failure(403, "Wrong password")
      const wrapped = await readWrappedKey(pool, { householdId: device.householdId, id: device.userId })
      if (!wrapped) throw failure(404, "The recording phone hasn't stored a wrapped seed yet")
      return { wrappedKey: wrapped.wrappedKey }
    }
  )
}
