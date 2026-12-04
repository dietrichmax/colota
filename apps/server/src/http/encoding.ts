/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyRequest } from "fastify"

/** Whether the request's Accept-Encoding takes this encoding, a q=0 counting as a refusal. */
export function acceptsEncoding({ headers }: FastifyRequest, encoding: string): boolean {
  return String(headers["accept-encoding"] ?? "")
    .toLowerCase()
    .split(",")
    .some((part) => {
      const [name, ...params] = part.split(";").map((value) => value.trim())
      const q = params.find((param) => param.startsWith("q="))
      return name === encoding && (q === undefined || Number(q.slice(2)) > 0)
    })
}
