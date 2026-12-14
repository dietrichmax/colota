/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// An address may hold quotes or spaces, so anything past the usual characters goes in single quotes.
const shellWord = (word: string) => (/^[\w.@+-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)

/** The command an admin of the server runs for a reset link, for the email typed on the sign-in page. */
export const resetCommand = (email: string) =>
  `docker compose run --rm colota admin.cjs reset-password ${shellWord(email.trim() || "you@example.com")}`
