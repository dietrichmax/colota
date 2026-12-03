/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { setupEndpointHost } from "./setupConfig"

/** A Colota Server pairing link, `colota://pair?server=<address>&code=<code>`, with the host the user confirms. */
export type PairingLink = { server: string; code: string; host: string }

const CODE = /^[A-Za-z0-9_-]{1,64}$/

/** The pairing a link's two parameters describe, or null when either can't be one. */
export function readPairing(server: unknown, code: unknown): PairingLink | null {
  // Printable ASCII only: a lookalike or invisible character would show one host and connect to another.
  if (typeof server !== "string" || typeof code !== "string" || !CODE.test(code) || /[^\x21-\x7e]|[?#]/.test(server)) {
    return null
  }
  const host = setupEndpointHost(server)
  return host ? { server, code, host } : null
}

/** A pasted pairing link, or null when it isn't one. */
export function parsePairingLink(text: string): PairingLink | null {
  const query = /^colota:\/\/pair\?(.*)$/i.exec(text.trim())?.[1]
  if (query === undefined) return null
  const params = new Map<string, string>()
  for (const part of query.split("&")) {
    const at = part.indexOf("=")
    if (at < 0) return null
    try {
      const name = decodeURIComponent(part.slice(0, at))
      if (params.has(name)) return null
      params.set(name, decodeURIComponent(part.slice(at + 1)))
    } catch {
      return null
    }
  }
  return readPairing(params.get("server"), params.get("code"))
}
