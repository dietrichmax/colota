/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { PasswordRefusal } from "../api/request.ts"
import { tooManyAttempts } from "./tooManyAttempts.ts"

/** What a refused password check tells the user; `failed` names what didn't work. */
export function passwordMessage(result: PasswordRefusal, failed: string): string {
  switch (result.kind) {
    case "wrong":
      return "Wrong password."
    case "limited":
      return tooManyAttempts(result.retryAfterSeconds)
    case "failed":
      return `${failed} didn't work. Try again.`
  }
}
