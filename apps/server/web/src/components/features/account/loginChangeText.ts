/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { unlockMessage } from "../../../history/unlock.ts"
import type { ChangeResult } from "../../../password/changeLogin.ts"
import { isShortPassword, SHORT_PASSWORD_MESSAGE } from "../../../password/rules.ts"
import { passwordMessage } from "../../../utils/passwordMessage.ts"

export type LoginField = "email" | "password"

/** What keeps the form from going out, before any key is derived. */
export function loginChangeProblem(
  field: LoginField,
  email: string,
  entered: { newEmail: string; newPassword: string }
): string | null {
  if (field === "email") {
    return entered.newEmail.trim().toLowerCase() === email.toLowerCase() ? "This is your email already." : null
  }
  return isShortPassword(entered.newPassword) ? SHORT_PASSWORD_MESSAGE : null
}

export function loginChangeMessage(result: Exclude<ChangeResult, { kind: "ok" }>, field: LoginField): string {
  switch (result.kind) {
    case "emailTaken":
      return "Another account on this server uses this email."
    case "unanswered":
      return `The server didn't answer, but the change may have gone through. If your old ${field} no longer works, use the new one.`
    case "stale":
      return unlockMessage(result)
    default:
      return passwordMessage(result, field === "email" ? "Changing the email" : "Changing the password")
  }
}
