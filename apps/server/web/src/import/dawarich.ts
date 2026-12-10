/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { entryLines, entryText, NotAZip, type ZipEntry, zipEntries } from "./zip.ts"

/** A point of the export in the units Dawarich writes, null where it has none. */
export type ImportPoint = {
  at: number
  lat: number
  lon: number
  accuracy: number | null
  altitude: number | null
  bearing: number | null
  battery: number | null
  batteryStatus: number | null
}

export class NotDawarich extends Error {}

/** The first day the server takes, 2000-01-01, in Unix seconds. */
const FIRST_SECOND = Date.UTC(2000, 0, 1) / 1000
// A phone clock slightly ahead still counts.
const FUTURE_SECONDS = 5 * 60

/** Dawarich's account export: a `manifest.json` naming its format and one point per line in `points/*.jsonl`. */
export async function openExport(file: Blob): Promise<ZipEntry[]> {
  let entries: ZipEntry[]
  try {
    entries = await zipEntries(file)
  } catch (error) {
    if (error instanceof NotAZip) throw new NotDawarich(error.message)
    throw error
  }
  const manifest = entries.find((entry) => entry.name === "manifest.json")
  if (!manifest || !namesFormat(await entryText(file, manifest))) throw new NotDawarich("No Dawarich manifest")
  return entries
    .filter((entry) => entry.name.startsWith("points/") && entry.name.endsWith(".jsonl"))
    .sort((a, b) => a.name.localeCompare(b.name))
}

// Other ZIPs carry a manifest.json too; only one that names its format is Dawarich's.
function namesFormat(manifest: string): boolean {
  try {
    const format = JSON.parse(manifest)?.format_version
    return typeof format === "string" || typeof format === "number"
  } catch {
    return false
  }
}

const numberOf = (value: unknown) => {
  const number = typeof value === "string" && value.trim() ? Number(value) : value
  return typeof number === "number" && Number.isFinite(number) ? number : null
}
const within = (value: number | null, min: number, max: number) =>
  value !== null && value >= min && value <= max ? value : null

/**
 * One line of a points file, or null for a point the history can't hold: no time or position, a position off the
 * globe, a time before 2000 or in the future. Velocity is left out, since Dawarich mixes km/h and m/s in it.
 */
export function readPoint(line: string, nowSeconds: number): ImportPoint | null {
  let value: Record<string, unknown>
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof value !== "object" || value === null) return null
  const at = numberOf(value.timestamp)
  const lat = within(numberOf(value.latitude), -90, 90)
  const lon = within(numberOf(value.longitude), -180, 180)
  if (at === null || lat === null || lon === null) return null
  if (at < FIRST_SECOND || at > nowSeconds + FUTURE_SECONDS) return null
  const accuracy = numberOf(value.accuracy)
  return {
    at: Math.floor(at),
    lat,
    lon,
    accuracy: accuracy !== null && accuracy >= 0 ? accuracy : null,
    altitude: numberOf(value.altitude),
    bearing: within(numberOf(value.course), 0, 360),
    battery: within(numberOf(value.battery), 0, 100),
    // 0 is Dawarich's unknown; the history knows 1 discharging, 2 charging, 3 full.
    batteryStatus: within(numberOf(value.battery_status), 1, 3)
  }
}

/** The points of one file in the order written, and how many lines held none the history can take. */
export async function readPoints(
  file: Blob,
  entry: ZipEntry,
  nowSeconds: number,
  signal?: AbortSignal
): Promise<{ points: ImportPoint[]; skipped: number }> {
  const points: ImportPoint[] = []
  let skipped = 0
  for await (const line of entryLines(file, entry, signal)) {
    if (!line.trim()) continue
    const point = readPoint(line, nowSeconds)
    if (point) points.push(point)
    else skipped++
  }
  return { points, skipped }
}
