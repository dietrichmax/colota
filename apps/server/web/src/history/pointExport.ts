/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// The app's ExportConverters.kt written again: every point as one entry, as the app's Data export writes them. The
// golden files golden/export/points.* pin both.

import {
  csvField,
  type ExportFormat,
  type ExportRow,
  isoTime,
  jsonNum,
  jsonText,
  numOrZero,
  statusLabel,
  xmlEscape
} from "./exportText.ts"

/** Writes a file in parts, so a whole history never has to be one string: the header, rows page by page, the end. */
export type PointWriter = { header: string; rows: (rows: ExportRow[]) => string; footer: () => string }

function csv(): PointWriter {
  let id = 0
  return {
    header: "id,timestamp,iso_time,latitude,longitude,accuracy,altitude,speed,bearing,battery,battery_status,note\n",
    rows: (rows) =>
      rows
        .map(
          (row) =>
            [
              id++,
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
            ].join(",") + "\n"
        )
        .join(""),
    footer: () => ""
  }
}

function geoJson(): PointWriter {
  let first = true
  const feature = (row: ExportRow) => {
    const props = [`"time": "${isoTime(row.timestamp)}"`]
    const put = (key: string, value: string) => value !== "null" && props.push(`"${key}": ${value}`)
    put("accuracy", jsonNum(row.accuracy))
    put("altitude", jsonNum(row.altitude))
    put("speed", jsonNum(row.speed))
    put("bearing", jsonNum(row.bearing))
    put("battery", jsonNum(row.battery))
    put("battery_status", jsonText(statusLabel(row.batteryStatus)))
    put("note", jsonText(row.note))
    const separator = first ? "" : ","
    first = false
    return (
      `${separator}\n    {\n      "type": "Feature",\n      "geometry": {\n        "type": "Point",` +
      `\n        "coordinates": [${row.longitude}, ${row.latitude}]\n      },` +
      `\n      "properties": {\n        ${props.join(", ")}\n      }\n    }`
    )
  }
  return {
    header: '{\n  "type": "FeatureCollection",\n  "features": [',
    rows: (rows) => rows.map(feature).join(""),
    footer: () => "\n  ]\n}\n"
  }
}

function gpx(now: number): PointWriter {
  return {
    header:
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="Colota" xmlns="http://www.topografix.com/GPX/1/1">\n' +
      "  <metadata>\n" +
      "    <name>Colota Location Export</name>\n" +
      `    <time>${isoTime(Math.floor(now / 1000))}</time>\n` +
      "  </metadata>\n" +
      "  <trk>\n" +
      "    <name>Colota Track Export</name>\n" +
      "    <trkseg>\n",
    rows: (rows) =>
      rows
        .map(
          (row) =>
            `      <trkpt lat="${row.latitude.toFixed(6)}" lon="${row.longitude.toFixed(6)}">\n` +
            `        <ele>${numOrZero(row.altitude)}</ele>\n` +
            `        <time>${isoTime(row.timestamp)}</time>\n` +
            "        <extensions>\n" +
            `          <accuracy>${numOrZero(row.accuracy)}</accuracy>\n` +
            `          <speed>${numOrZero(row.speed)}</speed>\n` +
            `          <bearing>${numOrZero(row.bearing)}</bearing>\n` +
            `          <battery>${numOrZero(row.battery)}</battery>\n` +
            `          <battery_status>${statusLabel(row.batteryStatus) ?? ""}</battery_status>\n` +
            `          <note>${row.note === null ? "" : xmlEscape(row.note)}</note>\n` +
            "        </extensions>\n" +
            "      </trkpt>\n"
        )
        .join(""),
    footer: () => "    </trkseg>\n  </trk>\n</gpx>\n"
  }
}

function kml(): PointWriter {
  // The path through every point closes the file, so its coordinates wait until then.
  const path: string[] = []
  const placemark = (row: ExportRow) => {
    const coordinates = `${row.longitude},${row.latitude},${numOrZero(row.altitude)}`
    path.push(coordinates)
    const data = (name: string, value: string) => `        <Data name="${name}"><value>${value}</value></Data>\n`
    return (
      "    <Placemark>\n" +
      `      <TimeStamp><when>${isoTime(row.timestamp)}</when></TimeStamp>\n` +
      `      <description>Accuracy: ${numOrZero(row.accuracy)}m, Speed: ${numOrZero(row.speed)}m/s</description>\n` +
      "      <ExtendedData>\n" +
      data("accuracy", numOrZero(row.accuracy)) +
      data("altitude", numOrZero(row.altitude)) +
      data("speed", numOrZero(row.speed)) +
      data("bearing", numOrZero(row.bearing)) +
      data("battery", numOrZero(row.battery)) +
      data("battery_status", statusLabel(row.batteryStatus) ?? "") +
      data("note", row.note === null ? "" : xmlEscape(row.note)) +
      "      </ExtendedData>\n" +
      "      <Point>\n" +
      `        <coordinates>${coordinates}</coordinates>\n` +
      "      </Point>\n" +
      "    </Placemark>\n"
    )
  }
  return {
    header:
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<kml xmlns="http://www.opengis.net/kml/2.2">\n' +
      "  <Document>\n" +
      "    <name>Colota Location Export</name>\n" +
      "    <description>Exported tracks from Colota Tracking</description>\n" +
      '    <Style id="pathStyle">\n' +
      "      <LineStyle>\n" +
      "        <color>ff0000ff</color>\n" +
      "        <width>4</width>\n" +
      "      </LineStyle>\n" +
      "    </Style>\n",
    rows: (rows) => rows.map(placemark).join(""),
    footer: () =>
      "    <Placemark>\n" +
      "      <name>Track Path</name>\n" +
      "      <styleUrl>#pathStyle</styleUrl>\n" +
      "      <LineString>\n" +
      "        <tessellate>1</tessellate>\n" +
      "        <coordinates>\n" +
      `          ${path.join("\n          ")}\n` +
      "        </coordinates>\n" +
      "      </LineString>\n" +
      "    </Placemark>\n" +
      "  </Document>\n" +
      "</kml>\n"
  }
}

/** A writer for one file; `now` is the GPX export time. */
export function pointWriter(format: ExportFormat, now = Date.now()): PointWriter {
  switch (format) {
    case "csv":
      return csv()
    case "geojson":
      return geoJson()
    case "gpx":
      return gpx(now)
    case "kml":
      return kml()
  }
}

/** The points as one file, as the app's `ExportConverters.convert` writes them. */
export function convertPoints(format: ExportFormat, rows: ExportRow[], now = Date.now()): string {
  const writer = pointWriter(format, now)
  return writer.header + writer.rows(rows) + writer.footer()
}
