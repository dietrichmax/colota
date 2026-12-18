/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash } from "node:crypto"
import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { bytes } from "../http/schemas.ts"
import { countSessionRead } from "../http/limits.ts"
import { PLACES, readList, type SealedList, storeList, TRIP_EDITS } from "../lists/sealedLists.ts"

// A 12-byte IV and a 16-byte tag around plaintext padded to a power of two from 1 KiB to 256 KiB (FORMATS.md).
const SEALED_SIZES = [1, 2, 4, 8, 16, 32, 64, 128, 256].map((kib) => kib * 1024 + 28)

/**
 * The account's named places and its trip edits, each one sealed list that the browser and every phone of the user
 * read and that the browser and the recording phone replace.
 */
export function sealedListRoutes(app: FastifyInstance, pool: Pool) {
  for (const list of [PLACES, TRIP_EDITS]) listRoutes(app, pool, list)
}

function listRoutes(app: FastifyInstance, pool: Pool, list: SealedList) {
  const { path } = list
  type Body = { version: number } & Record<SealedList["column"], string>
  const body = {
    type: "object",
    required: ["version", list.column],
    additionalProperties: { not: {} },
    properties: {
      version: { type: "integer", minimum: 0, maximum: 2147483646 },
      [list.column]: { anyOf: SEALED_SIZES.map(bytes) }
    }
  }
  const answer = ({ version, sealed }: { version: number; sealed: string | null }) => ({
    version,
    [list.column]: sealed
  })
  const sealedOf = (body: Body) => Buffer.from(body[list.column], "base64")

  app.get(`/api/${path}`, async ({ user }) => {
    await countSessionRead(pool, user.id)
    return answer(await readList(pool, { householdId: user.householdId, userId: user.id }, list))
  })

  app.put<{ Body: Body }>(`/api/${path}`, { schema: { body } }, async ({ user, body }) => {
    await countSessionRead(pool, user.id)
    const browser = { householdId: user.householdId, userId: user.id, browser: true } as const
    return { version: await storeList(pool, browser, list, body.version, sealedOf(body)) }
  })

  // The tag hashes the bytes, not the version, since a restore can bring a version back with another list.
  app.get<{ Headers: { "if-none-match"?: string } }>(
    `/v1/${path}`,
    { config: { device: "read" } },
    async ({ device, headers }, reply) => {
      const stored = await readList(pool, device, list)
      if (stored.sealed) {
        const tag = `"${createHash("sha256").update(stored.sealed, "base64").digest("base64")}"`
        reply.header("etag", tag)
        if (headers["if-none-match"] === tag) return reply.code(304).send()
      }
      return answer(stored)
    }
  )

  app.put<{ Body: Body }>(
    `/v1/${path}`,
    { config: { device: "upload" }, schema: { body } },
    async ({ device, body }) => ({
      version: await storeList(pool, device, list, body.version, sealedOf(body))
    })
  )
}
