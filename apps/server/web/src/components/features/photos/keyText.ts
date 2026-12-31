/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ImmichAccount, ImmichAccountResult } from "../../../api/immich.ts"

/** What an API key needs to show photos. */
const NEEDED = ["asset.read", "asset.view", "user.read"]

const listed = (permissions: string[]) => new Intl.ListFormat("en-GB").format(permissions)

export const NEEDED_TEXT = listed(NEEDED)

/** What it also needs to upload photos. */
export const UPLOAD = "asset.upload"
export const ALL_TEXT = listed([...NEEDED, UPLOAD])

export const mayUpload = (account: ImmichAccount) => mayDoEverything(account) || account.permissions.includes(UPLOAD)

export const mayDoEverything = ({ permissions }: ImmichAccount) => permissions.includes("all")

/** The permissions the key is missing, such as "asset.view and user.read", empty when it has them all. */
export function missingText(account: ImmichAccount): string {
  const missing = NEEDED.filter((permission) => !account.permissions.includes(permission))
  return mayDoEverything(account) ? "" : listed(missing)
}

/** What the stored key can do and whether to warn about it, null when it couldn't be checked. */
export function keyState(check: ImmichAccountResult): { text: string; warning: boolean } | null {
  if (check.kind === "refused") return { text: "no longer works", warning: true }
  if (check.kind !== "ok") return null
  const missing = missingText(check.account)
  if (missing) return { text: `missing ${missing}`, warning: true }
  return { text: mayUpload(check.account) ? "can view and upload photos" : "can view photos", warning: false }
}
