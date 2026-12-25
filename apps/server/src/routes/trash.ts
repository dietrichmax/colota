/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { failure } from "../errors.ts"
import { deviceHas } from "../http/etag.ts"
import { needPassword } from "../http/loginLimits.ts"
import { idParams, loginKey, object, sealedJson, strictObject } from "../http/schemas.ts"
import { countSessionRead } from "../http/limits.ts"
import {
  emptyTrash,
  listTrash,
  moveToTrash,
  purgeTrash,
  restoreTrash,
  trashFromPhone,
  trashOfDevice
} from "../history/trash.ts"

// Lowercase, since the entry is sealed for the ID as it is spelled.
const entryId = { type: "string", pattern: "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$" }
const entry = strictObject({ id: entryId, sealed: sealedJson(1, 2, 4, 8, 16) })
type Entry = { id: string; sealed: string }

/** The browser and the recording phone fill the trash, the browser restores it and the phone removes what is due. */
export function trashRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/trash", async ({ user }) => {
    await countSessionRead(pool, user.id)
    return listTrash(pool, user)
  })

  app.post<{ Body: Entry }>("/api/trash", { schema: { body: entry } }, async ({ user, body }, reply) => {
    await countSessionRead(pool, user.id)
    return reply.code(201).send(await moveToTrash(pool, user, body.id, Buffer.from(body.sealed, "base64")))
  })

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
    { schema: { body: object({ password: loginKey }) } },
    async (request, reply) => {
      const { user, body } = request
      // Removing for good can't be undone, so a stolen session alone must not do it.
      await needPassword(pool, request, body.password)
      await emptyTrash(pool, user)
      return reply.code(204).send()
    }
  )

  // A phone reads it on every pass, and sealed entries don't compress.
  app.get("/v1/trash", { config: { device: "read" } }, async (request, reply) => {
    const trash = await trashOfDevice(pool, request.device)
    return deviceHas(request, reply, JSON.stringify(trash)) ? reply.code(304).send() : { trash }
  })

  app.post<{ Body: Entry }>(
    "/v1/trash",
    { config: { device: "upload" }, schema: { body: entry } },
    async ({ device, body }, reply) => {
      await trashFromPhone(pool, device, body.id, Buffer.from(body.sealed, "base64"))
      return reply.code(204).send()
    }
  )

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
