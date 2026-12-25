/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import { MAP_STYLE_URL_DARK, MAP_STYLE_URL_LIGHT } from "../../../../packages/shared/src/map.ts"
import { acceptsEncoding } from "../http/encoding.ts"
import { type WebFile, type WebFiles, withMapSource } from "../web/files.ts"
import { webHeaders } from "../web/headers.ts"
import type { MapSource, MapSources } from "../web/mapSource.ts"

/** The hosts the map loads its style, tiles, fonts and icons from. */
const originsOf = ({ map, layers }: MapSource) => [
  ...new Set(
    [...(map ? [map.style, map.dark] : [MAP_STYLE_URL_LIGHT, MAP_STYLE_URL_DARK]), ...layers.map(({ url }) => url)]
      .filter((url) => url != null)
      .map((url) => new URL(url).origin)
  )
]

const FILE_HEADERS = webHeaders([])
// A worker runs under its own file's CSP. The map's one may load after an admin changed the map and must still reach
// the one its page names. The password's one sees the password, so it reaches only this server.
const MAP_WORKER_HEADERS = webHeaders(["https:", "http:"])

export function webRoutes(app: FastifyInstance, files: WebFiles, sources: MapSources) {
  const html = files.get("/")!.raw.toString()
  if (html.split("</head>").length !== 2) throw new Error("The web UI's index.html needs one </head>")
  type Answer = { file: WebFile; headers: ReturnType<typeof webHeaders> }
  let built: (Answer & { source: MapSource }) | undefined

  /** The page and its headers for the stored maps, built again only when they changed. */
  async function pageForMap(): Promise<Answer> {
    const source = await sources.current()
    if (built?.source !== source) {
      built = { source, file: withMapSource(html, source), headers: webHeaders(originsOf(source)) }
    }
    return built
  }

  for (const [url, stored] of files) {
    const fixed = {
      file: stored,
      headers: url.startsWith("/assets/maplibre-gl-worker") ? MAP_WORKER_HEADERS : FILE_HEADERS
    }
    app.get(url, { config: { public: true } }, async (request, reply) => {
      const { file, headers } = url === "/" ? await pageForMap() : fixed
      reply.headers(headers).type(file.type).header("vary", "accept-encoding")
      if (file.br && acceptsEncoding(request, "br")) return reply.header("content-encoding", "br").send(file.br)
      if (file.gzip && acceptsEncoding(request, "gzip")) {
        return reply.header("content-encoding", "gzip").send(file.gzip)
      }
      return reply.send(file.raw)
    })
  }
}
