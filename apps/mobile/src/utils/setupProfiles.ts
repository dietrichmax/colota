/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { PROFILE_CONDITION_TYPES } from "@colota/shared"
import { defaultProfileDelays } from "../constants"
import type { TrackingProfile } from "../types/global"
import { flagOr, isAtLeast, isObject, isOneOf, isPositive, isText } from "./setupValues"

export type ImportProfile = Omit<TrackingProfile, "id" | "createdAt">

const BLUETOOTH_ADDRESS = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i

const trimmed = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

/** The profiles of a setup link, without those that miss a value the service needs. */
export function parseProfiles(raw: unknown): ImportProfile[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((p: unknown) => {
    if (!isObject(p) || !isText(p.name)) return []
    if (!isAtLeast(p.interval, 1) || !isAtLeast(p.distance, 0) || !isAtLeast(p.syncInterval, 0)) return []
    const condition = parseCondition(p.condition)
    if (!condition) return []

    const delays = defaultProfileDelays(condition.type)
    return {
      name: p.name,
      interval: p.interval,
      distance: p.distance,
      syncInterval: p.syncInterval,
      priority: typeof p.priority === "number" ? p.priority : 10,
      activationDelay: isAtLeast(p.activationDelay, 0) ? p.activationDelay : delays.activationDelay,
      deactivationDelay: isAtLeast(p.deactivationDelay, 0) ? p.deactivationDelay : delays.deactivationDelay,
      accuracyThreshold:
        isAtLeast(p.accuracyThreshold, 1) && Number.isInteger(p.accuracyThreshold) ? p.accuracyThreshold : null,
      enabled: flagOr(p.enabled, true),
      condition
    }
  })
}

function parseCondition(raw: unknown): TrackingProfile["condition"] | null {
  if (!isObject(raw) || !isOneOf(PROFILE_CONDITION_TYPES, raw.type)) return null
  const type = raw.type
  switch (type) {
    case "speed_above":
    case "speed_below":
      return isPositive(raw.speedThreshold) ? { type, speedThreshold: raw.speedThreshold } : null
    case "wifi_ssid": {
      const ssid = trimmed(raw.ssid)
      return ssid ? { type, ssid } : null
    }
    case "bluetooth_device": {
      const bluetoothAddress = trimmed(raw.bluetoothAddress)
      const bluetoothName = trimmed(raw.bluetoothName)
      if (!BLUETOOTH_ADDRESS.test(bluetoothAddress)) return null
      return { type, bluetoothAddress: bluetoothAddress.toUpperCase(), ...(bluetoothName && { bluetoothName }) }
    }
    default:
      return { type }
  }
}
