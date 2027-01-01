/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { requireAdmin } from "../accounts/accounts.ts"
import { failure } from "../errors.ts"
import { countSessionRead } from "../http/limits.ts"
import { idParams, object } from "../http/schemas.ts"
import { browserLoads } from "../settings.ts"
import type { Basemap, LayerFields, MapSources } from "../web/mapSource.ts"

type BasemapBody = { style: string; dark: string; attribution: string; elevation: boolean }

const NEEDS_URL = "needs the https:// address of a map style JSON, or http://localhost"

/** The address, or undefined where browsers wouldn't load it. Its host goes into the CSP, so only a plain host name passes. */
function mapUrl(value: string): URL | undefined {
  const url = URL.parse(value)
  const plain = url && browserLoads(url) && /^[a-z0-9.-]+$/.test(url.hostname) && !url.username && !url.password
  return plain ? url : undefined
}

/** Without a style maps.mxd.codes shows. The errors never repeat a URL, which can carry a key. */
function basemapFrom({ style, dark, attribution, elevation }: BasemapBody): Basemap | null {
  if (!style && !dark) return null
  const light = mapUrl(style)
  if (!light) throw failure(400, `The style ${NEEDS_URL}`)
  const darkUrl = dark ? mapUrl(dark) : null
  if (darkUrl === undefined) throw failure(400, `The style for dark mode ${NEEDS_URL}`)
  return { style: light.href, dark: darkUrl?.href ?? null, attribution: attribution.trim(), elevation }
}

/**
 * Kept as typed, since a URL's href would escape the braces MapLibre fills in. So the slashes have to be there: the
 * browser takes `https:/host` for a path on this server, which would then see the tiles looked at.
 */
function tileUrl(value: string): string {
  const named = ["{z}", "{x}", "{y}"].every((part) => value.includes(part))
  if (!named || !/^https?:\/\//i.test(value) || !mapUrl(value))
    throw failure(400, "The tile URL needs an https:// address with {z}, {x} and {y}, or http://localhost")
  return value
}

function layerFrom(body: LayerFields): LayerFields {
  const name = body.name.trim()
  if (!name) throw failure(400, "The layer needs a name")
  const url = body.type === "raster" ? tileUrl(body.url.trim()) : mapUrl(body.url)?.href
  if (!url) throw failure(400, `The style ${NEEDS_URL}`)
  const attribution = body.attribution.trim()
  // A style names its credits, which the browser shows without one typed here; a tile URL names none.
  if (body.type === "raster" && !attribution) throw failure(400, "Raster tiles need their attribution")
  if (body.minZoom > body.maxZoom) throw failure(400, "Min zoom can't be above max zoom")
  return { ...body, name, url, attribution }
}

// PostgreSQL refuses a NUL, and the page shows each text on one line.
const line = (maxLength: number) => ({ type: "string", maxLength, pattern: "^[^\\u0000-\\u001f\\u007f]*$" })
const zoom = { type: "integer", minimum: 0, maximum: 24 }

const basemapSchema = object({
  style: { type: "string", maxLength: 2000 },
  dark: { type: "string", maxLength: 2000 },
  attribution: line(300),
  elevation: { type: "boolean" }
})

const layerSchema = object({
  type: { enum: ["raster", "style"] },
  name: line(60),
  url: line(2000),
  attribution: line(300),
  minZoom: zoom,
  maxZoom: zoom
})

export function mapRoutes(app: FastifyInstance, pool: Pool, sources: MapSources) {
  app.get("/api/map", async ({ user }) => {
    await countSessionRead(pool, user.id)
    return sources.current()
  })

  // Without the basemap: the app's user sets that on the phone.
  app.get("/v1/map/layers", { config: { device: "read" } }, async () => ({ layers: (await sources.current()).layers }))

  app.put<{ Body: BasemapBody }>("/api/map", { schema: { body: basemapSchema } }, async ({ user, body }, reply) => {
    requireAdmin(user)
    await countSessionRead(pool, user.id)
    await sources.storeBasemap(basemapFrom(body))
    return reply.code(204).send()
  })

  app.post<{ Body: LayerFields }>(
    "/api/map/layers",
    { schema: { body: layerSchema } },
    async ({ user, body }, reply) => {
      requireAdmin(user)
      await countSessionRead(pool, user.id)
      if (!(await sources.addLayer(layerFrom(body)))) throw failure(400, "The server has no room for another layer")
      return reply.code(204).send()
    }
  )

  app.put<{ Params: { id: string }; Body: LayerFields }>(
    "/api/map/layers/:id",
    { schema: { params: idParams, body: layerSchema } },
    async ({ user, params, body }, reply) => {
      requireAdmin(user)
      await countSessionRead(pool, user.id)
      if (!(await sources.changeLayer(params.id, layerFrom(body)))) throw failure(404, "This layer no longer exists")
      return reply.code(204).send()
    }
  )

  app.delete<{ Params: { id: string } }>(
    "/api/map/layers/:id",
    { schema: { params: idParams } },
    async ({ user, params }, reply) => {
      requireAdmin(user)
      await countSessionRead(pool, user.id)
      await sources.removeLayer(params.id)
      return reply.code(204).send()
    }
  )
}
