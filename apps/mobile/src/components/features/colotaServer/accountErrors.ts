/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { TranslationKey } from "../../../i18n/options"

/** What a failed account read or unlock tells the user, or null when they cancelled the unlock themselves. */
export function accountError(code: string | undefined): TranslationKey | null {
  if (code === "E_CANCELLED") return null
  if (code === "E_NO_LOCK") return "colotaServer.err.noLock"
  if (code === "E_NO_WORDS") return "colotaServer.err.noWords"
  if (code === "E_REFUSED") return "colotaServer.err.removed"
  if (code === "E_RATE_LIMITED") return "colotaServer.err.busy"
  if (code === "E_UNTRUSTED") return "colotaServer.err.untrusted"
  if (code === "E_RETRY") return "colotaServer.err.offline"
  return "colotaServer.err.account"
}
