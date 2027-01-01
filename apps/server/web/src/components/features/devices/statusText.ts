/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Device } from "../../../api/devices.ts"
import type { DeviceStatus } from "../../../history/deviceStatus.ts"
import { isoTime } from "../../../history/exportText.ts"
import { type Point, UNKNOWN } from "../../../history/points.ts"
import type { DateRange } from "../../../history/range.ts"
import { ago, viewerDate } from "../../../utils/dates.ts"

/** `fix` is the docs page that solves it. */
export type Problem = { title: string; text: string; fix?: string }

const OFF_FIX = "https://colota.app/docs/guides/troubleshooting/#tracking-is-off"
const LOCATION_FIX = "https://colota.app/docs/guides/troubleshooting/#location-is-off"
const PRECISE_FIX = "https://colota.app/docs/guides/troubleshooting/#only-the-approximate-location-is-allowed"
const TRACKING_FIX = "https://colota.app/docs/guides/troubleshooting/#app-doesnt-track-in-background"
const BATTERY_FIX = "https://colota.app/docs/guides/battery-optimization/#android-battery-settings"

// The silence mail goes out after the same time.
const SILENT_MS = 24 * 3_600_000

// A phone that rests in a pause zone stores a point about once an hour but keeps calling.
const RESTING_MS = 3_600_000

/**
 * Whether the recording phone hasn't called for a day without saying that it stopped tracking, since it calls no more
 * then. Before that a night or a day without Wi-Fi is normal.
 */
export const isSilent = ({ recording, lastUsedAt }: Device, status: DeviceStatus | null, now = Date.now()) =>
  recording && lastUsedAt !== null && now - Date.parse(lastUsedAt) >= SILENT_MS && status?.tracking !== false

/** Whether a silent phone's points can be missing in a range: only from the day of its last contact on. */
export const mayLackPoints = ({ lastUsedAt }: Device, { to }: DateRange) =>
  lastUsedAt !== null && viewerDate(new Date(lastUsedAt)) <= to

/**
 * What keeps the phone from tracking, worst first, since nothing records while tracking is off, then its silence, which
 * shows without a recovery key too.
 */
export function problemsOf(device: Device, status: DeviceStatus | null, now = Date.now()): Problem[] {
  const problems = status ? reportedBy(status) : []
  if (isSilent(device, status, now)) {
    problems.push({ title: "No recent report", text: `Open Colota on ${device.name} to check sync.` })
  }
  return problems
}

function reportedBy(status: DeviceStatus): Problem[] {
  const problems: Problem[] = []
  if (status.tracking === false) {
    problems.push({
      title: "Tracking is off",
      text: "Colota records nothing until tracking is on again.",
      fix: OFF_FIX
    })
  }
  if (status.locationOn === false) {
    problems.push({
      title: "Location is off on the phone",
      text: "Android gives Colota no position until location is turned on again.",
      fix: LOCATION_FIX
    })
  }
  if (status.locationAlways === false) {
    problems.push({
      title: "Location isn't allowed all the time",
      text: "Android lets Colota use the location only while it's open, so tracking stops in the background.",
      fix: TRACKING_FIX
    })
  }
  // Without location all the time the warning above sends the owner to the same setting already.
  if (status.locationPrecise === false && status.locationAlways !== false) {
    problems.push({
      title: "Only the approximate location is allowed",
      text: "Android tells Colota only roughly where the phone is, so points are far off or missing.",
      fix: PRECISE_FIX
    })
  }
  if (status.batteryOptimized === true) {
    problems.push({
      title: "Battery optimization is on",
      text: "Android can put Colota to sleep in the background, so tracking stops.",
      fix: BATTERY_FIX
    })
  }
  return problems
}

/**
 * How the phone is doing in one sentence. `lastPoint` is its newest point in Unix seconds, null when there is none or
 * no password can open the history and undefined while it opens. A contact an hour newer than that point is named too, so a resting
 * phone doesn't look dead. A silent phone's word on recording and unsent points is out of date, so it is left out.
 */
export function phoneState(
  device: Device,
  status: DeviceStatus | null,
  lastPoint: number | null | undefined,
  now = Date.now()
): string {
  const silent = isSilent(device, status, now)
  const recording =
    device.recording && !silent && status?.tracking !== false && status?.locationOn !== false ? "Recording. " : ""
  if (lastPoint === undefined) return `${recording}Last point …`
  const contact = device.lastUsedAt && ago(device.lastUsedAt, now)
  const rests =
    lastPoint !== null && device.lastUsedAt && Date.parse(device.lastUsedAt) - lastPoint * 1000 >= RESTING_MS
  const last =
    lastPoint !== null
      ? `Last point ${ago(isoTime(lastPoint), now)}${rests ? `, last contact ${contact}` : ""}`
      : contact
        ? `Last contact ${contact}`
        : "Not connected yet"
  const unsent = silent ? null : (status?.unsent ?? null)
  const sent =
    unsent === null
      ? ""
      : unsent === 0
        ? ", everything sent"
        : `, ${unsent === 1 ? "1 point" : `${unsent.toLocaleString()} points`} not sent yet`
  return `${recording}${last}${sent}.`
}

const CHARGE: Record<number, string> = { 2: "charging", 3: "full" }

/** The battery the phone stored with its point, or null when it stored none. */
export function batteryText({ battery, batteryStatus }: Pick<Point, "battery" | "batteryStatus">): string | null {
  if (battery === UNKNOWN) return null
  const charge = CHARGE[batteryStatus]
  return charge ? `${battery}%, ${charge}` : `${battery}%`
}

/** The app and Android version the phone runs, or null when it said neither. */
export function appText({ app, android }: DeviceStatus): string | null {
  const parts = [app && `Colota ${app}`, android && `Android ${android}`].filter(Boolean)
  return parts.length > 0 ? parts.join(" on ") : null
}

const said = (value: boolean | null, yes: string, no: string) => (value === null ? "unknown" : value ? yes : no)
const timeOf = (seconds: number | null) => (seconds === null ? "unknown" : isoTime(seconds))

/** What a bug report needs about the phone, in UTC so it reads the same anywhere. No name and no position. */
export function diagnosticsText(device: Device, status: DeviceStatus, version: string): string {
  const unsent = status.unsent === null ? "unknown" : String(status.unsent)
  return [
    `Colota Server ${version}`,
    `Phone: ${status.model ?? "unknown"}, Android ${status.android ?? "unknown"}, Colota ${status.app ?? "unknown"}`,
    `Status from: ${timeOf(status.sealed)}`,
    `Tracking: ${said(status.tracking, "on", "off")}`,
    `Location: ${said(status.locationOn, "on", "off")}`,
    `Location all the time: ${said(status.locationAlways, "yes", "no")}`,
    `Precise location: ${said(status.locationPrecise, "yes", "no")}`,
    `Battery optimization: ${said(status.batteryOptimized, "on", "off")}`,
    `Unsent points: ${status.unsentSince === null ? unsent : `${unsent} since ${isoTime(status.unsentSince)}`}`,
    `Recording phone: ${device.recording ? "yes" : "no"}`,
    `Last contact: ${device.lastUsedAt ?? "never"}`
  ].join("\n")
}
