/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { BrowserSession } from "../../../api/account.ts"
import { dayOf } from "../../../utils/dates.ts"

const labelOf = (session: BrowserSession) => session.label ?? "Unknown browser"

export const browserName = (session: BrowserSession) => (session.current ? "This browser" : labelOf(session))

/** Until when it stays signed in, else when it was last used; this browser also names itself. */
export function browserStatus(session: BrowserSession): string {
  const { keptUntil, current } = session
  if (current) {
    return `${labelOf(session)}, ${keptUntil ? `stays signed in until ${dayOf(keptUntil)}` : "asks for your password after a reload"}`
  }
  return keptUntil ? `Stays signed in until ${dayOf(keptUntil)}` : `Last used on ${dayOf(session.lastUsedAt)}`
}
