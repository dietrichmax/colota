/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Point, UNKNOWN } from "./points.ts"
import { type DateRange, unitOf } from "./range.ts"
import { colorAt, type TrackPoint } from "./timeline.ts"
import type { ExportFormat, ExportRow } from "./exportText.ts"
import { convertTrips } from "./tripExport.ts"
import type { Trip } from "../../../../../packages/shared/src/trips.ts"

/** The app's export formats in the app's words, in the order of its export dialog. */
export const EXPORT_FORMATS: {
  format: ExportFormat
  label: string
  description: string
  extension: string
  type: string
}[] = [
  {
    format: "geojson",
    label: "GeoJSON",
    description:
      "QGIS, Mapbox, Leaflet. One point per recording, and the only format Colota re-imports without losing a field.",
    extension: ".geojson",
    type: "application/geo+json"
  },
  {
    format: "gpx",
    label: "GPX",
    description: "GPS Exchange Format - Garmin, Strava, sport watches, tracking apps.",
    extension: ".gpx",
    type: "application/gpx+xml"
  },
  {
    format: "kml",
    label: "KML",
    description: "Google Earth, Google Maps, ArcGIS.",
    extension: ".kml",
    type: "application/vnd.google-earth.kml+xml"
  },
  {
    format: "csv",
    label: "CSV",
    description: "Comma-separated table - Excel, Google Sheets, data analysis.",
    extension: ".csv",
    type: "text/csv"
  }
]

const scaled = (value: number, by: number) => (value === UNKNOWN ? null : value / by)

/** Why a year can't be exported and what to do instead. */
export const yearNote = (range: DateRange) =>
  unitOf(range) === "year"
    ? "A year shows fewer points. Export your whole history under Settings › Export & import."
    : undefined

/** A point in the units of the app's export, from those of FORMATS.md. */
export const exportRow = (point: Point): ExportRow => ({
  timestamp: point.at,
  latitude: point.lat / 1e7,
  longitude: point.lon / 1e7,
  accuracy: scaled(point.accuracy, 1),
  altitude: scaled(point.altitude, 1),
  speed: scaled(point.speed, 100),
  bearing: scaled(point.bearing, 10),
  battery: scaled(point.battery, 1),
  batteryStatus: scaled(point.batteryStatus, 1),
  note: point.noteText
})

/**
 * The trips as a file to download, named as the app names a day's export. A day keeps its own numbers, so one trip
 * saved alone keeps its number and colour. A longer range's trips must be in time order: they are numbered from 1
 * through it, since a day's own numbers repeat in a week. `alone` names the file after the one trip of a trip's page, as
 * the app's Trip detail does.
 */
export function exportFile(
  format: ExportFormat,
  trips: Trip<TrackPoint>[],
  { from, to }: DateRange,
  alone = false,
  now = Date.now()
) {
  const { extension, type } = EXPORT_FORMATS.find((entry) => entry.format === format)!
  const exported = trips.map((trip, i) => {
    const index = from === to ? trip.index : i + 1
    return { index, color: colorAt(index), rows: trip.locations.map((location) => exportRow(location.point)) }
  })
  const name = alone
    ? `colota_trip${exported[0].index}_${from}`
    : `colota_trips_${from === to ? from : `${from}_${to}`}`
  return {
    name: `${name}${extension}`,
    type,
    text: convertTrips(format, exported, now)
  }
}

/** Hands a file to the browser's downloads, so the points never leave it. */
export function saveFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  // Firefox can drop a download whose address is revoked at once.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
