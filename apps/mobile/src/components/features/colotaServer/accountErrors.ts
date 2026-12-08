/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { TranslationKey } from "../../../i18n/options"
import { t as translate } from "../../../i18n/t"
import { formatWait } from "../../../utils/dashboardState"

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

/** What the password field says about a refusal; `E_REFUSED` carries the status and `E_RATE_LIMITED` the wait. */
export function passwordError(code: string | undefined, message: string | undefined): string | null {
  if (code === "E_REFUSED" && message === "403") return translate("colotaServer.browser.err.wrong")
  if (code === "E_REFUSED" && message === "409") return translate("colotaServer.browser.err.changed")
  // Wrong passwords count like wrong logins of the account.
  if (code === "E_RATE_LIMITED") {
    const s = Number(message)
    if (!Number.isFinite(s) || s <= 0) return translate("colotaServer.browser.err.limitedLater")
    return translate("colotaServer.browser.err.limited", { duration: formatWait(s) })
  }
  return null
}
