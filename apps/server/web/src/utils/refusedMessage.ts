/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { limitOf, type PasswordRefusal, type Refused } from "../api/request.ts"
import { tooManyAttempts } from "./tooManyAttempts.ts"

/** What a refused request tells the user; `failed` names what didn't work. */
export const refusedMessage = (result: Refused, failed: string) =>
  result.kind === "limited" ? tooManyAttempts(result.retryAfterSeconds) : `${failed} didn't work. Try again.`

/** The same for the error a failed request threw. */
export const errorMessage = (error: unknown, failed: string) =>
  refusedMessage(limitOf(error) ?? { kind: "failed" }, failed)

export const passwordMessage = (result: PasswordRefusal, failed: string) =>
  result.kind === "wrong" ? "Wrong password." : refusedMessage(result, failed)
