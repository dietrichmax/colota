/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { textOf } from "../http/textOf.ts"

export type Release = { version: string; date: string; text: string }

/** Written by the docs (`apps/docs/content/server-releases.md`). GitHub Pages serves it. */
export const RELEASE_URL = "https://colota.app/server-releases/index.json"

const MAX_BYTES = 64 * 1024
const TIMEOUT_MS = 5_000

/** The newest version in the file, or null while it names none. */
export async function readNewest(url: string): Promise<Release | null> {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`status ${response.status}`)
  }
  const { version, date, text } = JSON.parse(await textOf(response, MAX_BYTES))
  if (version === undefined) return null
  const valid =
    /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(version) &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(Date.parse(date)) &&
    typeof text === "string"
  if (!valid) throw new Error("the newest version can't be read")
  return { version, date, text }
}

/** Whether `version` came after `other`, by its numbers. */
export const isNewer = (version: string, other: string) => version.localeCompare(other, "en", { numeric: true }) > 0
