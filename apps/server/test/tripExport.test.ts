import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { ExportFormat, ExportRow } from "../web/src/history/exportText.ts"
import { convertTrips, type TripExport } from "../web/src/history/tripExport.ts"

const golden = (name: string) =>
  readFileSync(new URL(`../../mobile/android/app/src/test/resources/golden/export/${name}`, import.meta.url), "utf8")

/** The export time in GPX, which the app's test also takes out. */
const norm = (text: string) =>
  text.replaceAll("\r\n", "\n").replace(/(<metadata>[\s\S]*?<time>)[\s\S]*?(<\/time>)/, "$1NORM$2")

const row = (values: Partial<ExportRow> & Pick<ExportRow, "timestamp" | "latitude" | "longitude">): ExportRow => ({
  accuracy: null,
  altitude: null,
  speed: null,
  bearing: null,
  battery: null,
  batteryStatus: null,
  note: null,
  ...values
})

// The fixture of the app's ExportConvertersTest, which wrote the golden files.
const TRIPS: TripExport[] = [
  {
    index: 1,
    color: "#3B82F6",
    rows: [
      row({
        latitude: 48.137154,
        longitude: 11.576124,
        timestamp: 1700000000,
        accuracy: 8.5,
        altitude: 520.2,
        speed: 1.4,
        bearing: 270.5,
        battery: 91,
        batteryStatus: 2
      }),
      row({
        latitude: 48.138001,
        longitude: 11.577003,
        timestamp: 1700000060,
        accuracy: 12,
        altitude: 525,
        speed: 2,
        bearing: 275,
        battery: 90,
        batteryStatus: 3
      })
    ]
  },
  {
    index: 2,
    color: "#10B981",
    rows: [
      row({
        latitude: 48.14,
        longitude: 11.58,
        timestamp: 1700001000,
        accuracy: 5,
        altitude: 530,
        speed: 3,
        bearing: 10,
        battery: 88,
        batteryStatus: 1
      }),
      row({
        latitude: 48.1405,
        longitude: 11.5811,
        timestamp: 1700001060,
        accuracy: 6.2,
        altitude: 0,
        speed: 0,
        bearing: 0,
        battery: 87,
        batteryStatus: 0
      })
    ]
  }
]

for (const [format, file] of [
  ["csv", "trip.csv"],
  ["geojson", "trip.geojson"],
  ["gpx", "trip.gpx"],
  ["kml", "trip.kml"]
] as [ExportFormat, string][]) {
  test(`a ${format} export from the browser is byte for byte the app's, so tools read both alike`, () => {
    assert.equal(norm(convertTrips(format, TRIPS)), norm(golden(file)))
  })
}

// The app's noteFixture: a note each format escapes differently and a point with nothing but its position.
const NOTE_TRIPS: TripExport[] = [
  {
    index: 1,
    color: "#3B82F6",
    rows: [
      row({
        latitude: 52.520008,
        longitude: 13.404954,
        timestamp: 1700000000,
        accuracy: 4.5,
        altitude: 34.1,
        speed: 0.8,
        bearing: 90,
        battery: 64,
        batteryStatus: 1,
        note: 'Café 🦌, "big" <antlers> & more'
      }),
      row({ latitude: 52.5205, longitude: 13.4061, timestamp: 1700000120 })
    ]
  }
]

for (const format of ["csv", "geojson", "gpx", "kml"] as ExportFormat[]) {
  test(`a ${format} export with a note and unknown values is the app's too, so neither drifts where the fixture is thin`, () => {
    assert.equal(norm(convertTrips(format, NOTE_TRIPS)), norm(golden(`trip-note.${format}`)))
  })
}

test("no trips still give a file each tool opens", () => {
  assert.equal(convertTrips("csv", []).trim().split("\n").length, 1)
  assert.deepEqual(JSON.parse(convertTrips("geojson", [])).features, [])
  assert.match(convertTrips("gpx", []), /<\/gpx>$/)
  assert.match(convertTrips("kml", []), /<\/kml>$/)
})
