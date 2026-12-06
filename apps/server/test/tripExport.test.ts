import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { convertTrips, type ExportFormat, type ExportRow, type TripExport } from "../web/src/history/tripExport.ts"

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

test("a note reaches every format, escaped as each one needs, and an unknown value is left out or written as 0", () => {
  const trips = [
    {
      index: 1,
      color: "#3B82F6",
      rows: [
        row({ latitude: 52.52, longitude: 13.405, timestamp: 1700000000, note: 'deer, "big" <antlers>' }),
        row({ latitude: 48.8566, longitude: 2.3522, timestamp: 1700003600 })
      ]
    }
  ]
  assert.match(convertTrips("csv", trips), /"deer, ""big"" <antlers>"/)
  const geoJson = convertTrips("geojson", trips)
  assert.equal(JSON.parse(geoJson).features[0].properties.note, 'deer, "big" <antlers>')
  assert.equal(JSON.parse(geoJson).features[1].properties.speed, undefined)
  assert.match(convertTrips("gpx", trips), /<note>deer, &quot;big&quot; &lt;antlers&gt;<\/note>/)
  assert.match(convertTrips("gpx", trips), /<speed>0<\/speed>/)
  assert.match(convertTrips("kml", trips), /&lt;antlers&gt;/)
})

test("no trips still give a file each tool opens", () => {
  assert.equal(convertTrips("csv", []).trim().split("\n").length, 1)
  assert.deepEqual(JSON.parse(convertTrips("geojson", [])).features, [])
  assert.match(convertTrips("gpx", []), /<\/gpx>$/)
  assert.match(convertTrips("kml", []), /<\/kml>$/)
})
