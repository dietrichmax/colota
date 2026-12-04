/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyInstance } from "fastify"
import { acceptsEncoding } from "../http/encoding.ts"
import type { WebFiles } from "../web/files.ts"
import { WEB_HEADERS } from "../web/headers.ts"

export function webRoutes(app: FastifyInstance, files: WebFiles) {
  for (const [url, file] of files) {
    app.get(url, { config: { public: true } }, async (request, reply) => {
      reply.headers(WEB_HEADERS).type(file.type).header("vary", "accept-encoding")
      if (file.br && acceptsEncoding(request, "br")) return reply.header("content-encoding", "br").send(file.br)
      if (file.gzip && acceptsEncoding(request, "gzip")) {
        return reply.header("content-encoding", "gzip").send(file.gzip)
      }
      return reply.send(file.raw)
    })
  }
}
