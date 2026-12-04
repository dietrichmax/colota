/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** The link the app reads, `colota://pair?server=<address>&code=<code>`. */
export const pairingLink = (origin: string, code: string) =>
  `colota://pair?server=${encodeURIComponent(origin)}&code=${encodeURIComponent(code)}`

/** True for an address only this computer reaches, so a phone couldn't use a link made from it. */
export const onlyThisComputer = (hostname: string) =>
  hostname === "localhost" ||
  hostname.endsWith(".localhost") ||
  hostname.startsWith("127.") ||
  hostname === "[::1]" ||
  hostname === "0.0.0.0"
