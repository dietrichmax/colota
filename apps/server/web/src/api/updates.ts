/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { getJson, sendForDialog, jsonInit } from "./request.ts"

/** The daily check for a new version. Without `on` the other two are null; `newest` is null on the newest version. */
export type Updates = {
  on: boolean
  checkedAt: string | null
  newest: { version: string; date: string; text: string } | null
}

/** Admins only. */
export const readUpdates = () => getJson<Updates>("/api/updates", (body) => typeof body?.on === "boolean")

export async function setUpdateCheck(on: boolean): Promise<boolean> {
  return (await sendForDialog("/api/updates", jsonInit({ on }, "PUT")))?.ok ?? false
}
