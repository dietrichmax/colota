/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// The app's ExportFormatting.kt: how both export writers print a value.

export type ExportFormat = "geojson" | "gpx" | "kml" | "csv"

/** A point as the app's export reads it: degrees, metres, metres per second; null when unknown. */
export type ExportRow = {
  timestamp: number
  latitude: number
  longitude: number
  accuracy: number | null
  altitude: number | null
  speed: number | null
  bearing: number | null
  battery: number | null
  batteryStatus: number | null
  note: string | null
}

export const isoTime = (seconds: number) => new Date(seconds * 1000).toISOString()
export const numOrZero = (value: number | null) => String(value ?? 0)
export const jsonNum = (value: number | null) => (value === null ? "null" : String(value))
export const jsonText = (value: string | null) => (value === null ? "null" : JSON.stringify(value))

const STATUS = ["Unknown", "Unplugged/Discharging", "Charging", "Full"]
export const statusLabel = (status: number | null) =>
  status === null ? null : (STATUS[status] ?? `Unknown (${status})`)

const XML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }
export const xmlEscape = (text: string) => text.replace(/[&<>"']/g, (char) => XML[char])

export const csvField = (text: string | null) =>
  text === null ? "" : /[,"\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
