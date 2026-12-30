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

// The browser keeps the key sealed and sends it with each request, so this server never stores or logs it. The key
// comes in the body, since a reverse proxy may log a request's address and headers.
const key = { type: "string", pattern: "^[\\x21-\\x7e]{1,200}$" }
// The `connection` that `GET /api/immich` answered when the browser read its key.
const connection = { type: "string", maxLength: 36 }
type Key = { key: string; connection: string }

export function immichRoutes(app: FastifyInstance, pool: Pool) {
  app.get("/api/immich", async ({ user }) => {
    await countSessionRead(pool, user.id)
    const immich = await readImmich(pool)
    if (!immich) return { immich: null }
    // Other users only need the address that opens Immich, not the internal one.
    const { address, openAddress, connection } = immich
    return { immich: { ...(user.role === "admin" && { address }), openAddress, connection } }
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

  // A key goes only to the Immich it was stored for, never to one an admin connected since.
  const address = async ({ connection }: Key) => {
    const immich = await readImmich(pool)
    if (!immich) throw failure(404, "This server isn't connected to Immich")
    if (immich.connection !== connection) throw failure(409, "The address of Immich changed meanwhile")
    return immich.address
  }

  app.post<{ Body: Key }>(
    "/api/immich/account",
    { schema: { body: object({ key, connection }) } },
    async ({ user, body }) => {
      await countPhotoRead(pool, user.id)
      return immichAccount(await address(body), body.key)
    }
  )

  app.post<{ Body: Key & { month: string } }>(
    "/api/immich/photos",
    { schema: { body: object({ key, connection, month: { type: "string", pattern: "^[0-9]{4}-(0[1-9]|1[0-2])$" } }) } },
    async ({ user, body }) => {
      await countPhotoRead(pool, user.id)
      return immichPhotos(await address(body), body.key, body.month)
    }
  )

  app.post<{ Body: Key & { size: "thumbnail" | "preview" }; Params: { id: string } }>(
    "/api/immich/photos/:id",
    { schema: { params: idParams, body: object({ key, connection, size: { enum: ["thumbnail", "preview"] } }) } },
    async ({ user, body, params }, reply) => {
      await countPhotoRead(pool, user.id)
      const { type, image } = await immichImage(await address(body), body.key, params.id, body.size)
      return reply.header("x-content-type-options", "nosniff").type(type).send(image)
    }
  )
}
