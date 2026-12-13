/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** Each part with its length in front, so the parts can be told apart again. */
export function frame(parts: Buffer[]): Buffer {
  return Buffer.concat(
    parts.flatMap((part) => {
      const size = Buffer.alloc(4)
      size.writeUInt32BE(part.length)
      return [size, part]
    })
  )
}

export function unframe(bytes: Buffer, expected: number): Buffer[] | undefined {
  const parts: Buffer[] = []
  for (let at = 0; at < bytes.length;) {
    if (at + 4 > bytes.length) return undefined
    const size = bytes.readUInt32BE(at)
    if (at + 4 + size > bytes.length) return undefined
    parts.push(bytes.subarray(at + 4, at + 4 + size))
    at += 4 + size
  }
  return parts.length === expected ? parts : undefined
}

/**
 * The parsed object, or undefined unless `json` is its one exact form: these fields in this order, no spaces, plain
 * numbers. Readers keep these bytes forever, so no two parsers may read them differently.
 */
export function readExact<T>(json: Buffer, order: readonly string[]): T | undefined {
  let value: Record<string, unknown>
  try {
    value = JSON.parse(json.toString())
  } catch {
    return undefined
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const exact = Buffer.from(JSON.stringify(Object.fromEntries(order.map((field) => [field, value[field]]))))
  return json.equals(exact) ? (value as T) : undefined
}
