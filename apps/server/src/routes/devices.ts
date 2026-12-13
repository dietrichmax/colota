/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { checkPassword } from "../accounts/accounts.ts"
import { cancelPairing, createPairing, listDevices, pair, removeDevice, setMailWhenSilent } from "../devices/devices.ts"
import { failure } from "../errors.ts"
import { countNetworkAttempt, countSessionRead } from "../http/limits.ts"
import { withLoginLimits } from "../http/loginLimits.ts"
import { type Mailer, newPhoneMail, sendLater } from "../mail/mail.ts"
import { idParams, loginKey, name } from "../http/schemas.ts"

export function deviceRoutes(app: FastifyInstance, pool: Pool, mailer: Mailer | undefined, url: string | undefined) {
  app.post<{ Body: { password: string } }>(
    "/api/pairings",
    {
      schema: {
        body: {
          type: "object",
          required: ["password"],
          additionalProperties: false,
          properties: { password: loginKey }
        }
      }
    },
    async (request, reply) => {
      const { user, body } = request
      // A device survives a password change, so a session alone must not add one.
      const checked = await withLoginLimits(pool, request, user.email, () => checkPassword(pool, user, body.password))
      if (!checked) throw failure(403, "Wrong password")
      const pairing = await createPairing(pool, user, checked)
      if (!pairing) throw failure(409, "The password changed meanwhile")
      return reply.code(201).send(pairing)
    }
  )

  app.delete("/api/pairings", async ({ user }, reply) => {
    await cancelPairing(pool, user)
    return reply.code(204).send()
  })

  app.get("/api/devices", async ({ user }) => listDevices(pool, user))

  app.patch<{ Params: { id: string }; Body: { mailWhenSilent: boolean } }>(
    "/api/devices/:id",
    {
      schema: {
        params: idParams,
        body: {
          type: "object",
          required: ["mailWhenSilent"],
          additionalProperties: false,
          properties: { mailWhenSilent: { type: "boolean" } }
        }
      }
    },
    async ({ user, body, params }, reply) => {
      await countSessionRead(pool, user.id)
      if (!(await setMailWhenSilent(pool, user, params.id, body.mailWhenSilent))) throw failure(404, "Not found")
      return reply.code(204).send()
    }
  )

  app.delete<{ Params: { id: string }; Body: { password: string } }>(
    "/api/devices/:id",
    {
      schema: {
        params: idParams,
        body: {
          type: "object",
          required: ["password"],
          additionalProperties: false,
          properties: { password: loginKey }
        }
      }
    },
    async (request, reply) => {
      const { user, body, params } = request
      // A stolen session must not be able to cut the owner's phone off.
      if (!(await withLoginLimits(pool, request, user.email, () => checkPassword(pool, user, body.password)))) {
        throw failure(403, "Wrong password")
      }
      if (!(await removeDevice(pool, user.householdId, user.id, params.id))) throw failure(404, "Not found")
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { code: string; name: string } }>(
    "/v1/pair",
    {
      config: { public: true },
      schema: {
        body: {
          type: "object",
          required: ["code", "name"],
          additionalProperties: false,
          properties: { code: { type: "string", maxLength: 64 }, name }
        }
      }
    },
    async ({ body, ip }, reply) => {
      await countNetworkAttempt(pool, ip)
      const paired = await pair(pool, body.code, body.name)
      if (!paired) throw failure(404, "This code doesn't exist or has expired")
      const { email, ...device } = paired
      sendLater(mailer, newPhoneMail(email, body.name, new Date(), url))
      return reply.code(201).send(device)
    }
  )
}
