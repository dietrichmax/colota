/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import ColotaServerService from "../services/ColotaServerService"
import { logger } from "./logger"

/**
 * Whether what the user deletes in the history goes to the trash of the Colota Server account: only on the phone that
 * records for it. A phone that lost the account's keys, or that the server refuses because it was removed (401), no
 * longer records (403) or was never registered (409), could never tell the server.
 */
export async function deletesToTrash(): Promise<boolean> {
  try {
    const status = await ColotaServerService.getStatus()
    if (!status || status.failure === "other_keys") return false
    return !(status.failure === "refused" && [401, 403, 409].includes(status.httpStatus ?? 0))
  } catch (error) {
    logger.error("[AccountTrash] Reading the sync status failed:", error)
    return false
  }
}
