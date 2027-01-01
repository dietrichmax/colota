/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { cancelPairing, createPairing, listDevices, pair, removeDevice, setMailWhenSilent } from "../devices/devices.ts"
import { failure } from "../errors.ts"
import { readCookie, SESSION_COOKIE } from "../http/cookies.ts"
import { countNetworkAttempt, countSessionRead } from "../http/limits.ts"
import { type Mailer, newPhoneMail, sendLater } from "../mail/mail.ts"
import { idParams, name, object } from "../http/schemas.ts"

export function deviceRoutes(app: FastifyInstance, pool: Pool, mailer: Mailer | undefined, url: string | undefined) {
  app.post("/api/pairings", async (request, reply) => {
    const { user } = request
    await countSessionRead(pool, user.id)
    return reply.code(201).send(await createPairing(pool, user, readCookie(request, SESSION_COOKIE)!))
  })

  app.delete("/api/pairings", async ({ user }, reply) => {
    await cancelPairing(pool, user)
    return reply.code(204).send()
  })

  app.get("/api/devices", async ({ user }) => listDevices(pool, user))

  app.patch<{ Params: { id: string }; Body: { mailWhenSilent: boolean } }>(
    "/api/devices/:id",
    { schema: { params: idParams, body: object({ mailWhenSilent: { type: "boolean" } }) } },
    async ({ user, body, params }, reply) => {
      await countSessionRead(pool, user.id)
      if (!(await setMailWhenSilent(pool, user, params.id, body.mailWhenSilent))) throw failure(404, "Not found")
      return reply.code(204).send()
    }
  )

  app.delete<{ Params: { id: string } }>(
    "/api/devices/:id",
    { schema: { params: idParams } },
    async ({ user, params }, reply) => {
      await countSessionRead(pool, user.id)
      if (!(await removeDevice(pool, user.householdId, user.id, params.id))) throw failure(404, "Not found")
      return reply.code(204).send()
    }
  )

  app.post<{ Body: { code: string; name: string } }>(
    "/v1/pair",
    { config: { public: true }, schema: { body: object({ code: { type: "string", maxLength: 64 }, name }) } },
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
