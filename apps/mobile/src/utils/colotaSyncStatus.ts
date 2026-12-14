/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { formatWhen } from "./geo"
import { t } from "../i18n/t"
import type { SyncStatus } from "../services/ColotaServerService"
import type { ThemeColors } from "../types/global"

export interface SyncStatusLine {
  text: string
  tone: "info" | "warning" | "error"
}

// A full server or a clock far off can clear, so the phone sends those days again by itself once a day.
const RETRIED = ["over_quota", "out_of_range"]

/** One line for the Colota Server screen and its Settings row: what stops sync first, then the last upload. */
export function describeSyncStatus(status: SyncStatus, now: Date = new Date()): SyncStatusLine {
  const upload =
    status.uploadedAt !== null
      ? t("colotaServer.status.lastUpload", { when: formatWhen(status.uploadedAt, now) })
      : t("colotaServer.status.noUpload")
  const line = (problem: string, tone: SyncStatusLine["tone"]) => ({ text: `${problem}. ${upload}`, tone })
  const days = (results: [string, number][]) => results.reduce((sum, [, n]) => sum + n, 0)
  const held = Object.entries(status.held)
  const refusedDays = days(held.filter(([result]) => !RETRIED.includes(result)))
  const fullDays = status.held.over_quota ?? 0
  const clockDays = status.held.out_of_range ?? 0

  if (status.failure === "refused" && status.httpStatus === 401) return line(t("colotaServer.status.removed"), "error")
  if (status.failure === "refused")
    return line(t("colotaServer.status.refused", { status: status.httpStatus ?? 0 }), "error")
  if (status.failure === "other_keys") return line(t("colotaServer.status.otherKeys"), "error")
  if (status.failure === "history") return line(t("colotaServer.status.history"), "error")
  if (refusedDays > 0) return line(t("colotaServer.status.held", { count: refusedDays, n: refusedDays }), "error")
  if (status.failure === "retry") return line(t("colotaServer.status.failed"), "warning")
  if (status.failure === "rate_limited") return line(t("colotaServer.status.rateLimited"), "warning")
  if (fullDays > 0) return line(t("colotaServer.status.full", { count: fullDays, n: fullDays }), "warning")
  if (clockDays > 0) return line(t("colotaServer.status.clock", { count: clockDays, n: clockDays }), "warning")
  return { text: upload, tone: "info" }
}

/** The glyph colour of a sync line: an error or warning tints it, anything else leaves the row's own. */
export function syncTint(tone: string | undefined, colors: ThemeColors): string | undefined {
  return tone === "error" ? colors.error : tone === "warning" ? colors.warning : undefined
}
