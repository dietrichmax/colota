/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { requireAdmin } from "../accounts/accounts.ts"
import { failure } from "../errors.ts"
import { countPhotoRead, countSessionRead } from "../http/limits.ts"
import { idParams, object } from "../http/schemas.ts"
import { checkImmich, readImmich, storeImmich } from "../immich/immichAddress.ts"
import { immichAccount, immichImage, immichPhotos } from "../immich/immichClient.ts"
import { originOf } from "../settings.ts"

type AddressBody = { address: string; openAddress: string }

const addressSchema = object({
  address: { type: "string", maxLength: 300 },
  openAddress: { type: "string", maxLength: 300 }
})

// The browser keeps the key sealed and sends it along each time, so this server never stores or logs it.
const KEY = "x-immich-key"
type Key = { [KEY]: string }
const keyHeaders = {
  type: "object",
  required: [KEY],
  properties: { [KEY]: { type: "string", pattern: "^[\\x21-\\x7e]{1,200}$" } }
}

export function immichRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/immich", async ({ user }) => {
    await countSessionRead(pool, user.id)
    const immich = await readImmich(pool)
    if (!immich) return { immich: null }
    // Other users only need the address that opens Immich, not the internal one.
    return { immich: user.role === "admin" ? immich : { openAddress: immich.openAddress } }
  })

  app.put<{ Body: AddressBody }>("/api/immich", { schema: { body: addressSchema } }, async ({ user, body }, reply) => {
    requireAdmin(user)
    await countSessionRead(pool, user.id)
    const address = originOf(body.address.trim())
    if (!address) throw failure(400, "The address Colota uses needs http:// or https:// and nothing after the host")
    const openAddress = body.openAddress.trim() ? originOf(body.openAddress.trim()) : null
    if (openAddress === undefined) {
      throw failure(400, "The address for opening Immich needs http:// or https:// and nothing after the host")
    }
    await checkImmich(address)
    await storeImmich(pool, { address, openAddress })
    return reply.code(204).send()
  })

  app.delete("/api/immich", async ({ user }, reply) => {
    requireAdmin(user)
    await countSessionRead(pool, user.id)
    await storeImmich(pool, null)
    return reply.code(204).send()
  })

  const address = async () => {
    const immich = await readImmich(pool)
    if (!immich) throw failure(404, "This server isn't connected to Immich")
    return immich.address
  }

  app.get<{ Headers: Key }>(
    "/api/immich/account",
    { schema: { headers: keyHeaders } },
    async ({ user, headers: { [KEY]: key } }) => {
      await countPhotoRead(pool, user.id)
      return immichAccount(await address(), key)
    }
  )

  app.get<{ Headers: Key; Querystring: { month: string } }>(
    "/api/immich/photos",
    {
      schema: {
        headers: keyHeaders,
        querystring: object({ month: { type: "string", pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$" } })
      }
    },
    async ({ user, headers: { [KEY]: key }, query }) => {
      await countPhotoRead(pool, user.id)
      return immichPhotos(await address(), key, query.month)
    }
  )

  app.get<{ Headers: Key; Params: { id: string }; Querystring: { size: "thumbnail" | "preview" } }>(
    "/api/immich/photos/:id",
    {
      schema: {
        headers: keyHeaders,
        params: idParams,
        querystring: object({ size: { enum: ["thumbnail", "preview"] } })
      }
    },
    async ({ user, headers: { [KEY]: key }, params, query }, reply) => {
      await countPhotoRead(pool, user.id)
      const { type, image } = await immichImage(await address(), key, params.id, query.size)
      return reply.header("x-content-type-options", "nosniff").type(type).send(image)
    }
  )
}
