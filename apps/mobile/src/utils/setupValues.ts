/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// Checks for the values of a setup link, which anyone may have written.

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

export const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0

export const isPositive = (value: unknown): value is number => typeof value === "number" && value > 0

export const isAtLeast = (value: unknown, min: number): value is number => typeof value === "number" && value >= min

export const isOneOf = <T extends string>(values: readonly T[], value: unknown): value is T =>
  values.includes(value as T)

export const flagOr = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback)

/** A whole number of at least 1, as the app's own fields take it. */
export const wholeFromOne = (value: number): number => Math.max(1, Math.floor(value))
