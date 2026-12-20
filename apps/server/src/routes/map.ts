/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { requireAdmin } from "../accounts/accounts.ts"
import { failure } from "../errors.ts"
import { countSessionRead } from "../http/limits.ts"
import { browserLoads } from "../settings.ts"
import type { MapSource, MapSources } from "../web/mapSource.ts"

type MapBody = { style: string; dark: string; attribution: string }

const NEEDS_URL = "needs the https:// address of a map style JSON, or http://localhost"

/** A style's address as the page names it, or undefined. Its host goes into the CSP, so only a plain host name passes. */
function styleUrl(value: string): string | undefined {
  const url = URL.parse(value)
  const plain = url && browserLoads(url) && /^[a-z0-9.-]+$/.test(url.hostname) && !url.username && !url.password
  return plain ? url.href : undefined
}

/** Without a style maps.mxd.codes shows. The errors never repeat a URL, which can carry a key. */
function sourceFrom({ style, dark, attribution }: MapBody): MapSource | null {
  if (!style && !dark) return null
  const light = styleUrl(style)
  if (!light) throw failure(400, `The style ${NEEDS_URL}`)
  const darkUrl = dark ? styleUrl(dark) : null
  if (darkUrl === undefined) throw failure(400, `The style for dark mode ${NEEDS_URL}`)
  if (!attribution.trim()) throw failure(400, "The map needs its attribution")
  return { style: light, dark: darkUrl, attribution: attribution.trim() }
}

export function mapRoutes(app: FastifyInstance, pool: Pool, sources: MapSources) {
  app.get("/api/map", async ({ user }) => {
    await countSessionRead(pool, user.id)
    return { map: await sources.current() }
  })

  app.put<{ Body: MapBody }>(
    "/api/map",
    {
      schema: {
        body: {
          type: "object",
          required: ["style", "dark", "attribution"],
          additionalProperties: false,
          properties: {
            style: { type: "string", maxLength: 2000 },
            dark: { type: "string", maxLength: 2000 },
            // PostgreSQL refuses a NUL, and the page shows the text on one line.
            attribution: { type: "string", maxLength: 300, pattern: "^[^\\u0000-\\u001f\\u007f]*$" }
          }
        }
      }
    },
    async ({ user, body }, reply) => {
      requireAdmin(user)
      await countSessionRead(pool, user.id)
      await sources.store(sourceFrom(body))
      return reply.code(204).send()
    }
  )
}
