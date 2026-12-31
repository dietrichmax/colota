/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** The body's text, read only up to `max` bytes, so an answer that never ends can't fill the memory. */
export async function textOf(response: Response, max: number): Promise<string> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.length
    if (size > max) throw new Error("too long")
    parts.push(part)
  }
  return Buffer.concat(parts).toString()
}
