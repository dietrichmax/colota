/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { checkPassword } from "../accounts/accounts.ts"
import { failure } from "../errors.ts"
import { withLoginLimits } from "../http/loginLimits.ts"
import { idParams, loginKey } from "../http/schemas.ts"
import { countSessionRead } from "../http/limits.ts"
import { emptyTrash, listTrash, moveToTrash, purgeTrash, restoreTrash, trashOfDevice } from "../history/trash.ts"

const date = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }

/** The browser fills and restores the trash; the recording phone removes what is due. */
export function trashRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/trash", async ({ user }) => {
    await countSessionRead(pool, user.id)
    return listTrash(pool, user)
  })

  app.post<{ Body: { from: string; to: string; points: number } }>(
    "/api/trash",
    {
      schema: {
        body: {
          type: "object",
          required: ["from", "to", "points"],
          additionalProperties: false,
          properties: { from: date, to: date, points: { type: "integer", minimum: 0, maximum: 100_000_000 } }
        }
      }
    },
    async ({ user, body }, reply) => {
      await countSessionRead(pool, user.id)
      return reply.code(201).send(await moveToTrash(pool, user, body.from, body.to, body.points))
    }
  )

  app.delete<{ Params: { id: string } }>("/api/trash/:id", { schema: { params: idParams } }, async (request, reply) => {
    const { user, params } = request
    await countSessionRead(pool, user.id)
    const restored = await restoreTrash(pool, user, params.id)
    if (restored === "missing") throw failure(404, "Not found")
    if (restored === "due") throw failure(409, "These points are being removed for good")
    return reply.code(204).send()
  })

  app.post<{ Body: { password: string } }>(
    "/api/trash/empty",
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
      // Removing for good can't be undone, so a stolen session alone must not do it.
      if (!(await withLoginLimits(pool, request, user.email, () => checkPassword(pool, user, body.password)))) {
        throw failure(403, "Wrong password")
      }
      await emptyTrash(pool, user)
      return reply.code(204).send()
    }
  )

  app.get("/v1/trash", { config: { device: "read" } }, async ({ device }) => ({
    trash: await trashOfDevice(pool, device)
  }))

  app.delete<{ Params: { id: string } }>(
    "/v1/trash/:id",
    { config: { device: "upload" }, schema: { params: idParams } },
    async ({ device, params }, reply) => {
      const purged = await purgeTrash(pool, device, params.id)
      if (purged === "missing") throw failure(404, "Not found")
      if (purged === "not due") throw failure(409, "These points can still be restored")
      return reply.code(204).send()
    }
  )
}
