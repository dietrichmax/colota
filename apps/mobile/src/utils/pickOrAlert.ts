/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { t } from "../i18n/t"
import { showAlert } from "../services/modalService"
import { logger } from "./logger"

/** Null when nothing was picked, also after telling the user that the picker did not open. */
export async function pickOrAlert<T>(screen: string, pick: () => Promise<T | null>): Promise<T | null> {
  try {
    return await pick()
  } catch (err) {
    logger.error(`[${screen}] picker failed:`, err)
    showAlert(t("transfer.picker.title"), t("transfer.picker.message"), "error")
    return null
  }
}
