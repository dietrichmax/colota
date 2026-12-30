/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

type Properties = Record<string, object>

/** For the browser's routes and pairing: drops a field it doesn't know. */
export const object = (required: Properties, optional: Properties = {}) => ({
  type: "object",
  required: Object.keys(required),
  additionalProperties: false,
  properties: { ...required, ...optional }
})

/** For the device routes, the sealed lists and the trash: refuses a field it doesn't know, so a newer app can't lose data silently. */
export const strictObject = (required: Properties, optional?: Properties) => ({
  ...object(required, optional),
  additionalProperties: { not: {} }
})

export const name = { type: "string", minLength: 1, maxLength: 100, pattern: "^[^\\p{Cc}\\p{Zl}\\p{Zp}]*$" }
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

/** What the browser and the phone seal: a 12-byte IV and a 16-byte tag around JSON padded to a power of two (FORMATS.md). */
export const sealedJson = (...kib: number[]) => ({ anyOf: kib.map((size) => bytes(size * 1024 + 28)) })

/** A UTC day since 1970. */
export const dayNumber = { type: "integer", minimum: 0, maximum: 2147483647 }

/** `from` and `to` are UTC days; `readDays` refuses `from` after `to`. */
export const dayRange = strictObject({ from: dayNumber, to: dayNumber }, { blocks: { type: "boolean" } })

/** The browser may also ask for summaries. */
export const browserDayRange = { ...dayRange, properties: { ...dayRange.properties, summary: { type: "boolean" } } }
