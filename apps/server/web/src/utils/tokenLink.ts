/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export type TokenLink = { kind: "invite" | "reset"; token: string }

export const tokenLink = (origin: string, { kind, token }: TokenLink) => `${origin}/#${kind}=${token}`

/** The token of an invite or reset link, read from the fragment so it never reaches a server log. */
export function tokenFrom(hash: string): TokenLink | null {
  const match = /^#(invite|reset)=([A-Za-z0-9_-]{1,64})$/.exec(hash)
  return match && { kind: match[1] as TokenLink["kind"], token: match[2] }
}

/** Reads the token once and removes it from the address bar and this history entry. */
export function takeToken(
  where: Pick<Location, "hash" | "pathname" | "search">,
  entries: Pick<History, "replaceState">
): TokenLink | null {
  const link = tokenFrom(where.hash)
  if (link) entries.replaceState(null, "", where.pathname + where.search)
  return link
}
