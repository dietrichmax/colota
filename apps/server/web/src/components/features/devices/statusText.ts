/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Device } from "../../../api.ts"
import type { DeviceStatus } from "../../../history/deviceStatus.ts"
import { isoTime } from "../../../history/exportText.ts"
import { ago, dayOf, timeOnDay } from "../../../utils/dates.ts"

/** `fix` is the docs page that solves it. */
export type Problem = { title: string; text: string; fix?: string }

const OFF_FIX = "https://colota.app/docs/guides/troubleshooting/#tracking-is-off"
const LOCATION_FIX = "https://colota.app/docs/guides/troubleshooting/#location-is-off"
const PRECISE_FIX = "https://colota.app/docs/guides/troubleshooting/#only-the-approximate-location-is-allowed"
const TRACKING_FIX = "https://colota.app/docs/guides/troubleshooting/#app-doesnt-track-in-background"
const BATTERY_FIX = "https://colota.app/docs/guides/battery-optimization/#android-battery-settings"

const HOUR = 3_600_000
// A phone repeats an unchanged status every 6 hours; after a day without contact the silence mail goes out too.
const FRESH_MS = 6 * HOUR
const SILENT_MS = 24 * HOUR

/**
 * Whether the recording phone hasn't called for a day without saying that it stopped tracking, since it calls no more
 * then. Before that a night or a day without Wi-Fi is normal.
 */
export const isSilent = ({ recording, lastUsedAt }: Device, status: DeviceStatus | null, now = Date.now()) =>
  recording && lastUsedAt !== null && now - Date.parse(lastUsedAt) >= SILENT_MS && status?.tracking !== false

/**
 * What keeps the phone from tracking, worst first, since nothing records while tracking is off, then its silence, which
 * shows on a locked page too.
 */
export function problemsOf(device: Device, status: DeviceStatus | null, now = Date.now()): Problem[] {
  const problems = status ? reportedBy(status) : []
  if (isSilent(device, status, now)) {
    problems.push({ title: "No recent report", text: `Open Colota on ${device.name} to check sync.` })
  }
  return problems
}

/** The list's dot: green only for a recording phone that called lately and says it tracks. */
export function dotOf(
  device: Device,
  status: DeviceStatus | null,
  now = Date.now()
): "success" | "warning" | undefined {
  if (problemsOf(device, status, now).length > 0) return "warning"
  const called = device.lastUsedAt !== null && now - Date.parse(device.lastUsedAt) < FRESH_MS
  return device.recording && called && status?.tracking ? "success" : undefined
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

/** The list's line for a phone with a problem. */
export const problemLine = (problem: Problem, device: Device, now = Date.now()) =>
  device.lastUsedAt ? `${problem.title} · last contact ${ago(device.lastUsedAt, now)}` : problem.title

/** How many points wait on the phone and since when, or null when it didn't say. */
export function unsentText({ unsent, unsentSince }: DeviceStatus, now = Date.now()): string | null {
  if (unsent === null) return null
  if (unsent === 0) return "None"
  return unsentSince === null
    ? String(unsent)
    : `${unsent} since ${timeOnDay(new Date(unsentSince * 1000), now, (at) => dayOf(at.toISOString()))}`
}

/** Model, unless the phone is named after it as the app pairs it, Android version and pairing date. */
export function phoneLine(device: Device, status: DeviceStatus | null): string {
  const model = status?.model !== device.name && status?.model
  const parts = [model, status?.android && `Android ${status.android}`].filter(Boolean)
  return [...parts, `Paired on ${dayOf(device.createdAt)}`].join(" · ")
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
