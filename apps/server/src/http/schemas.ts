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

/** `from` and `to` are UTC days; `readDays` refuses `from` after `to`. */
export const dayRange = {
  type: "object",
  required: ["from", "to"],
  additionalProperties: { not: {} },
  properties: {
    from: { type: "integer", minimum: 0, maximum: 2147483647 },
    to: { type: "integer", minimum: 0, maximum: 2147483647 },
    blocks: { type: "boolean" }
  }
}

/** The browser may also ask for summaries. */
export const browserDayRange = { ...dayRange, properties: { ...dayRange.properties, summary: { type: "boolean" } } }
