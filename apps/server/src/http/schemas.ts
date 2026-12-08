/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export const name = { type: "string", minLength: 1, maxLength: 100, pattern: "^\\P{Cc}*$" }
export const email = { type: "string", format: "email", maxLength: 254 }
/** The login key of FORMATS.md: base64 of 32 bytes, so a client that sends the typed password gets a 400. */
export const loginKey = { type: "string", pattern: "^[A-Za-z0-9+/]{43}=$" }
export const base64 = { type: "string", pattern: "^[A-Za-z0-9+/]*={0,2}$" }
export const idParams = { type: "object", properties: { id: { type: "string", format: "uuid" } } }

/** Canonical base64 of exactly `length` bytes: the bits after the last byte are zero, so one value has one form. */
export function bytes(length: number) {
  const last = ["", "[AQgw]==", "[AEIMQUYcgkosw048]="][length % 3]
  const full = Math.floor(length / 3) * 4 + [0, 1, 2][length % 3]
  return { type: "string", pattern: `^[A-Za-z0-9+/]{${full}}${last}$` }
}

/** A UTC day since 1970. */
export const dayNumber = { type: "integer", minimum: 0, maximum: 2147483647 }

/** `from` and `to` are UTC days; `readDays` refuses `from` after `to`. */
export const dayRange = {
  type: "object",
  required: ["from", "to"],
  additionalProperties: { not: {} },
  properties: { from: dayNumber, to: dayNumber, blocks: { type: "boolean" } }
}

/** The browser may also ask for summaries. */
export const browserDayRange = { ...dayRange, properties: { ...dayRange.properties, summary: { type: "boolean" } } }
