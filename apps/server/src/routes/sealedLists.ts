/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { deviceHas } from "../http/etag.ts"
import { sealedJson, strictObject } from "../http/schemas.ts"
import { countSessionRead } from "../http/limits.ts"
import {
  PHOTO_CHOICES,
  PHOTOS,
  PLACES,
  readList,
  type SealedList,
  storeList,
  TRIP_EDITS
} from "../lists/sealedLists.ts"

const SEALED = sealedJson(1, 2, 4, 8, 16, 32, 64, 128, 256)

/**
 * The account's named places, its trip edits, its photos and its photo choices, each one sealed list that the browser
 * reads and replaces. Every phone of the user reads the first two as well and the recording phone replaces them.
 */
export function sealedListRoutes(app: FastifyInstance, pool: Pool) {
  for (const list of [PLACES, TRIP_EDITS, PHOTOS, PHOTO_CHOICES]) listRoutes(app, pool, list)
}

function listRoutes(app: FastifyInstance, pool: Pool, list: SealedList) {
  const { path } = list
  type Body = { version: number } & Record<SealedList["column"], string>
  const body = strictObject({
    version: { type: "integer", minimum: 0, maximum: 2147483646 },
    [list.column]: SEALED
  })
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

  // The phone shows no photos.
  if (list === PHOTOS || list === PHOTO_CHOICES) return

  // The tag hashes the bytes, not the version, since a restore can bring a version back with another list.
  app.get(`/v1/${path}`, { config: { device: "read" } }, async (request, reply) => {
    const stored = await readList(pool, request.device, list)
    if (stored.sealed && deviceHas(request, reply, Buffer.from(stored.sealed, "base64"))) return reply.code(304).send()
    return answer(stored)
  })

  app.put<{ Body: Body }>(
    `/v1/${path}`,
    { config: { device: "upload" }, schema: { body } },
    async ({ device, body }) => ({
      version: await storeList(pool, device, list, body.version, sealedOf(body))
    })
  )
}
