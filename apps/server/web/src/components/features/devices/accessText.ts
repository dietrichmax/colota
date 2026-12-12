/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { BrowserSession, Device } from "../../../api.ts"
import { ago, dayOf } from "../../../utils/dates.ts"
import { type Point, UNKNOWN } from "../../../history/points.ts"

/** Only what the server knows: whether the phone records and when it last called. */
export function phoneStatus(device: Device, now = Date.now()): string {
  if (!device.lastUsedAt) return `Paired ${dayOf(device.createdAt)} · not connected yet`
  const contact = ago(device.lastUsedAt, now)
  return device.recording ? `Records your history · last contact ${contact}` : `Last contact ${contact}`
}

/** When the server last heard from the phone. */
export function contactText(device: Device, now = Date.now()): string {
  return device.lastUsedAt ? `Last contact ${ago(device.lastUsedAt, now)}` : "Not connected yet"
}

const CHARGE: Record<number, string> = { 2: "charging", 3: "full" }

/** The battery the phone stored with its point, or null when it stored none. */
export function batteryText({ battery, batteryStatus }: Pick<Point, "battery" | "batteryStatus">): string | null {
  if (battery === UNKNOWN) return null
  const charge = CHARGE[batteryStatus]
  return charge ? `${battery}%, ${charge}` : `${battery}%`
}

const labelOf = (session: BrowserSession) => session.label ?? "Unknown browser"

export const browserName = (session: BrowserSession) => (session.current ? "This browser" : labelOf(session))

/** Kept unlocked and until when, else when it was last used; this browser also names itself. */
export function browserStatus(session: BrowserSession): string {
  const { keptUntil, current } = session
  if (current) {
    return `${labelOf(session)} · ${keptUntil ? `kept unlocked until ${dayOf(keptUntil)}` : "unlocks with your password"}`
  }
  return keptUntil ? `Kept unlocked until ${dayOf(keptUntil)}` : `Last used on ${dayOf(session.lastUsedAt)}`
}
