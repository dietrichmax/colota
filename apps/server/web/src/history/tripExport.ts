/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// The app's TripConverters.kt written again, so a file from the browser reads like one from the app; the app's golden
// files in golden/export/ pin both.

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

export type TripExport = { index: number; color: string; rows: ExportRow[] }

const isoTime = (seconds: number) => new Date(seconds * 1000).toISOString()
const numOrZero = (value: number | null) => String(value ?? 0)
const jsonNum = (value: number | null) => (value === null ? "null" : String(value))
const jsonText = (value: string | null) => (value === null ? "null" : JSON.stringify(value))

const STATUS = ["Unknown", "Unplugged/Discharging", "Charging", "Full"]
const statusLabel = (status: number | null) => (status === null ? null : (STATUS[status] ?? `Unknown (${status})`))

const XML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }
const xmlEscape = (text: string) => text.replace(/[&<>"']/g, (char) => XML[char])

const csvField = (text: string | null) =>
  text === null ? "" : /[,"\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text

/** #RRGGBB as KML's ffBBGGRR. */
const kmlColor = (hex: string) => {
  const h = hex.replace(/^#/, "")
  return h.length < 6 ? "ff0000ff" : `ff${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`
}

function csv(trips: TripExport[]): string {
  const header =
    "trip,id,timestamp,iso_time,latitude,longitude,accuracy,altitude,speed,bearing,battery,battery_status,note\n"
  const rows = trips.flatMap((trip) =>
    trip.rows.map((row, i) =>
      [
        trip.index,
        i,
        row.timestamp,
        isoTime(row.timestamp),
        row.latitude,
        row.longitude,
        numOrZero(row.accuracy),
        numOrZero(row.altitude),
        numOrZero(row.speed),
        numOrZero(row.bearing),
        numOrZero(row.battery),
        statusLabel(row.batteryStatus) ?? "",
        csvField(row.note)
      ].join(",")
    )
  )
  return header + rows.join("\n")
}

function geoJson(trips: TripExport[]): string {
  const features = trips.flatMap((trip) =>
    trip.rows.map((row) => {
      const props = [`"trip": ${trip.index}`, `"time": "${isoTime(row.timestamp)}"`]
      const put = (key: string, value: string) => value !== "null" && props.push(`"${key}": ${value}`)
      put("accuracy", jsonNum(row.accuracy))
      put("altitude", jsonNum(row.altitude))
      put("speed", jsonNum(row.speed))
      put("bearing", jsonNum(row.bearing))
      put("battery", jsonNum(row.battery))
      put("battery_status", jsonText(statusLabel(row.batteryStatus)))
      put("note", jsonText(row.note))
      return [
        "    {",
        '      "type": "Feature",',
        '      "geometry": {',
        '        "type": "Point",',
        `        "coordinates": [${row.longitude}, ${row.latitude}]`,
        "      },",
        '      "properties": {',
        `        ${props.join(", ")}`,
        "      }",
        "    }"
      ].join("\n")
    })
  )
  const list = features.length ? `[\n${features.join(",\n")}\n  ]` : "[]"
  return `{\n  "type": "FeatureCollection",\n  "features": ${list}\n}`
}

const extensions = (row: ExportRow, indent: string) =>
  [
    `<accuracy>${numOrZero(row.accuracy)}</accuracy>`,
    `<speed>${numOrZero(row.speed)}</speed>`,
    `<bearing>${numOrZero(row.bearing)}</bearing>`,
    `<battery>${numOrZero(row.battery)}</battery>`,
    `<battery_status>${statusLabel(row.batteryStatus) ?? ""}</battery_status>`,
    `<note>${row.note === null ? "" : xmlEscape(row.note)}</note>`
  ]
    .map((line) => `\n${indent}${line}`)
    .join("")

function gpx(trips: TripExport[], now: number): string {
  let out =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<gpx version="1.1" creator="Colota" xmlns="http://www.topografix.com/GPX/1/1">\n' +
    "  <metadata>\n" +
    "    <name>Colota Trip Export</name>\n" +
    `    <time>${isoTime(Math.floor(now / 1000))}</time>\n` +
    "  </metadata>"
  for (const trip of trips) {
    out += `\n  <trk>\n    <name>Trip ${trip.index}</name>\n    <trkseg>`
    for (const row of trip.rows) {
      out += `\n      <trkpt lat="${row.latitude.toFixed(6)}" lon="${row.longitude.toFixed(6)}">`
      out += `\n        <ele>${numOrZero(row.altitude)}</ele>`
      out += `\n        <time>${isoTime(row.timestamp)}</time>`
      out += `\n        <extensions>${extensions(row, "          ")}\n        </extensions>`
      out += "\n      </trkpt>"
    }
    out += "\n    </trkseg>\n  </trk>"
  }
  return `${out}\n</gpx>`
}

const coordinates = (row: ExportRow) => `${row.longitude},${row.latitude},${numOrZero(row.altitude)}`

function kml(trips: TripExport[]): string {
  let out =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<kml xmlns="http://www.opengis.net/kml/2.2">\n' +
    "  <Document>\n" +
    "    <name>Colota Trip Export</name>\n" +
    "    <description>Exported trips from Colota</description>"
  for (const trip of trips) {
    const style = `tripStyle${trip.index}`
    out += `\n    <Style id="${style}">\n      <LineStyle>\n        <color>${kmlColor(trip.color)}</color>`
    out += "\n        <width>4</width>\n      </LineStyle>\n    </Style>"
    out += `\n    <Folder>\n      <name>Trip ${trip.index}</name>`
    out += `\n      <Placemark>\n        <name>Trip ${trip.index} Path</name>\n        <styleUrl>#${style}</styleUrl>`
    out += "\n        <LineString>\n          <tessellate>1</tessellate>\n          <coordinates>"
    out += `\n            ${trip.rows.map(coordinates).join("\n            ")}`
    out += "\n          </coordinates>\n        </LineString>\n      </Placemark>"
    for (const row of trip.rows) {
      const data = (name: string, value: string) => `\n          <Data name="${name}"><value>${value}</value></Data>`
      out += `\n      <Placemark>\n        <TimeStamp><when>${isoTime(row.timestamp)}</when></TimeStamp>`
      out += `\n        <description>Trip ${trip.index} - Accuracy: ${numOrZero(row.accuracy)}m, Speed: ${numOrZero(row.speed)}m/s</description>`
      out += "\n        <ExtendedData>"
      out += data("accuracy", numOrZero(row.accuracy))
      out += data("altitude", numOrZero(row.altitude))
      out += data("speed", numOrZero(row.speed))
      out += data("bearing", numOrZero(row.bearing))
      out += data("battery", numOrZero(row.battery))
      out += data("battery_status", statusLabel(row.batteryStatus) ?? "")
      out += data("note", row.note === null ? "" : xmlEscape(row.note))
      out += "\n        </ExtendedData>"
      out += `\n        <Point>\n          <coordinates>${coordinates(row)}</coordinates>\n        </Point>`
      out += "\n      </Placemark>"
    }
    out += "\n    </Folder>"
  }
  return `${out}\n  </Document>\n</kml>`
}

/** The trips as one file of the format; `now` is the GPX export time. */
export function convertTrips(format: ExportFormat, trips: TripExport[], now = Date.now()): string {
  switch (format) {
    case "csv":
      return csv(trips)
    case "geojson":
      return geoJson(trips)
    case "gpx":
      return gpx(trips, now)
    case "kml":
      return kml(trips)
  }
}
