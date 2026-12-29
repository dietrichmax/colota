/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ImmichAccount, ImmichAccountResult } from "../../../api/immich.ts"

/** What an API key needs to show photos. */
const NEEDED = ["asset.read", "asset.view", "user.read"]

const listed = (permissions: string[]) => new Intl.ListFormat("en-GB").format(permissions)

export const NEEDED_TEXT = listed(NEEDED)

export const mayDoEverything = ({ permissions }: ImmichAccount) => permissions.includes("all")

/** The permissions the key lacks, such as "asset.view and user.read", empty when it has them all. */
export function missingText(account: ImmichAccount): string {
  const missing = NEEDED.filter((permission) => !account.permissions.includes(permission))
  return mayDoEverything(account) ? "" : listed(missing)
}

/** What the stored key is good for, and whether that needs a look; null when it couldn't be checked. */
export function keyState(check: ImmichAccountResult): { text: string; warning: boolean } | null {
  if (check.kind === "refused") return { text: "no longer works", warning: true }
  if (check.kind !== "ok") return null
  const missing = missingText(check.account)
  return missing ? { text: `lacks ${missing}`, warning: true } : { text: "may view", warning: false }
}
