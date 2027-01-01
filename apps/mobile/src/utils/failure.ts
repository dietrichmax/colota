/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** The native code or the error's name for the log: a message can quote server text or an address with an API key. */
export const failure = (err: unknown) =>
  (err as { code?: string }).code ?? (err instanceof Error ? err.name : "unknown")
