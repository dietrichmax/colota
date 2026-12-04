/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export const name = { type: "string", minLength: 1, maxLength: 100, pattern: "^\\P{Cc}*$" }
export const email = { type: "string", format: "email", maxLength: 254 }
export const password = { type: "string", minLength: 12, maxLength: 256 }
export const base64 = { type: "string", pattern: "^[A-Za-z0-9+/]*={0,2}$" }
export const passwordToCheck = { type: "string", maxLength: password.maxLength }
export const idParams = { type: "object", properties: { id: { type: "string", format: "uuid" } } }
