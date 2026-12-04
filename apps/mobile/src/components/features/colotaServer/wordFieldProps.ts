/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** For a field that takes recovery words: `visible-password` keeps the keyboard from learning, and maybe syncing, them. */
export const wordFieldProps = {
  autoCapitalize: "none",
  autoCorrect: false,
  keyboardType: "visible-password",
  importantForAutofill: "no"
} as const
