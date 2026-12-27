/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createHash } from "node:crypto"
import type { FastifyReply, FastifyRequest } from "fastify"

/** Tags the answer with the hash of `content` and says whether the device has it already, which gets 304 without a body. */
export function deviceHas({ headers }: FastifyRequest, reply: FastifyReply, content: string | Buffer): boolean {
  const tag = `"${createHash("sha256").update(content).digest("base64")}"`
  reply.header("etag", tag)
  return headers["if-none-match"] === tag
}
