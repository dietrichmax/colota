/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { failure } from "../errors.ts"
import { readCookie, SESSION_COOKIE } from "../http/cookies.ts"
import { blockBytes, object } from "../http/schemas.ts"
import { createImport, storeImportBatch } from "../history/imports.ts"
import { countImportUpload, countSessionRead } from "../http/limits.ts"
import { PHONE_BODY_BYTES } from "./phone.ts"

/** A browser importing another app's export: it seals the blocks, the server stores them as a phone's. */
export function importRoutes(app: FastifyInstance, pool: Pool, userLimit: number) {
  app.post("/api/imports", async (request, reply) => {
    const { user } = request
    await countSessionRead(pool, user.id)
    const created = await createImport(pool, user, readCookie(request, SESSION_COOKIE)!)
    if (!created) throw failure(404, "The account has no keys yet")
    return reply.code(201).send(created)
  })

  app.post<{ Body: { token: string; blocks: string[] } }>(
    "/api/imports/batches",
    {
      bodyLimit: PHONE_BODY_BYTES,
      // Before the body is read, so a refused one counts too.
      onRequest: async (request) => {
        await countImportUpload(pool, request.user.id)
      },
      schema: {
        body: object({
          token: { type: "string", maxLength: 64 },
          blocks: { type: "array", maxItems: 100, items: { type: "string" } }
        })
      }
    },
    (request) => {
      const { user, body } = request
      const blocks = blockBytes(body.blocks)
      return storeImportBatch(pool, user, readCookie(request, SESSION_COOKIE)!, body.token, blocks, userLimit)
    }
  )
}
