/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { bytes } from "../http/schemas.ts"
import { countSessionRead } from "../http/limits.ts"
import { readPlaces, storePlaces } from "../places/places.ts"

type Body = { version: number; places: string }

// A 12-byte IV and a 16-byte tag around plaintext padded to a power of two from 1 KiB to 256 KiB (FORMATS.md, Places).
const SEALED_SIZES = [1, 2, 4, 8, 16, 32, 64, 128, 256].map((kib) => kib * 1024 + 28)

const body = {
  type: "object",
  required: ["version", "places"],
  additionalProperties: { not: {} },
  properties: {
    version: { type: "integer", minimum: 0, maximum: 2147483646 },
    places: { anyOf: SEALED_SIZES.map(bytes) }
  }
}

const sealedOf = (places: string) => Buffer.from(places, "base64")

/**
 * The account's named places, one sealed list that the browser and every phone of the user read and that the browser
 * and the recording phone replace.
 */
export function placesRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/places", async ({ user }) => {
    await countSessionRead(pool, user.id)
    return readPlaces(pool, { householdId: user.householdId, userId: user.id })
  })

  app.put<{ Body: Body }>("/api/places", { schema: { body } }, async ({ user, body }) => {
    await countSessionRead(pool, user.id)
    const browser = { householdId: user.householdId, userId: user.id, browser: true } as const
    return { version: await storePlaces(pool, browser, body.version, sealedOf(body.places)) }
  })

  app.get("/v1/places", { config: { device: "read" } }, ({ device }) => readPlaces(pool, device))

  app.put<{ Body: Body }>(
    "/v1/places",
    { config: { device: "upload" }, schema: { body } },
    async ({ device, body }) => ({ version: await storePlaces(pool, device, body.version, sealedOf(body.places)) })
  )
}
