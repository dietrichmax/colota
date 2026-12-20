/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { frame, fromBase64, jsonOf, text } from "./bytes.ts"
import { blockKeyOf } from "./keys.ts"

/** What a phone says about itself (FORMATS.md, Device Status); null where it said nothing usable. */
export type DeviceStatus = {
  sealed: number | null
  model: string | null
  android: string | null
  app: string | null
  tracking: boolean | null
  locationOn: boolean | null
  locationAlways: boolean | null
  locationPrecise: boolean | null
  batteryOptimized: boolean | null
  unsent: number | null
  unsentSince: number | null
}

export type OpenedStatus = DeviceStatus | "unreadable"

const LABEL = text.encode("colota/device-status/v1")
const YEAR_2000 = 946_684_800

const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null)
const string = (value: unknown) => (typeof value === "string" ? value : null)
const boolean = (value: unknown) => (typeof value === "boolean" ? value : null)

/** Unix seconds from 2000 to a day ahead of this clock, since a date outside can't be shown. */
const time = (value: unknown, now: number) => {
  const seconds = count(value)
  return seconds !== null && seconds >= YEAR_2000 && seconds <= now / 1000 + 86_400 ? seconds : null
}

/** The status sealed for this device, or null when it doesn't open under this key or isn't a JSON object. */
export async function openStatus(
  blockKey: CryptoKey,
  id: string,
  base64: string,
  now = Date.now()
): Promise<DeviceStatus | null> {
  let fields: unknown
  try {
    const sealed = fromBase64(base64)
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData: frame([LABEL, text.encode(id)]) },
      blockKey,
      sealed.subarray(12)
    )
    fields = jsonOf(new Uint8Array(plaintext))
  } catch {
    return null
  }
  if (typeof fields !== "object" || fields === null || Array.isArray(fields)) return null
  const field = fields as Record<string, unknown>
  return {
    sealed: time(field.sealed, now),
    model: string(field.model),
    android: string(field.android),
    app: string(field.app),
    tracking: boolean(field.tracking),
    locationOn: boolean(field.locationOn),
    locationAlways: boolean(field.locationAlways),
    locationPrecise: boolean(field.locationPrecise),
    batteryOptimized: boolean(field.batteryOptimized),
    unsent: count(field.unsent),
    unsentSince: time(field.unsentSince, now)
  }
}

/** Each sending device's status by its ID. */
export async function openStatuses(
  recoveryKey: Uint8Array,
  devices: { id: string; status: string | null }[]
): Promise<Map<string, OpenedStatus>> {
  const blockKey = await blockKeyOf(recoveryKey)
  const opened = await Promise.all(
    devices.flatMap(({ id, status }) =>
      status === null ? [] : [openStatus(blockKey, id, status).then((open) => [id, open ?? "unreadable"] as const)]
    )
  )
  return new Map(opened)
}

export const readable = (status: OpenedStatus | undefined) => (status && status !== "unreadable" ? status : null)
