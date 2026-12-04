/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export const inviteLink = (origin: string, token: string) => `${origin}/#invite=${token}`

/** The token of an invite link, read from the fragment so it never reaches a server log. */
export function inviteTokenFrom(hash: string): string | null {
  return /^#invite=([A-Za-z0-9_-]{1,64})$/.exec(hash)?.[1] ?? null
}

/** Reads the invite token once and removes it from the address bar and this history entry. */
export function takeInviteToken(
  where: Pick<Location, "hash" | "pathname" | "search">,
  entries: Pick<History, "replaceState">
): string | null {
  const token = inviteTokenFrom(where.hash)
  if (token) entries.replaceState(null, "", where.pathname + where.search)
  return token
}
