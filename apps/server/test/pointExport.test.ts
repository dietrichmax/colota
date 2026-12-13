import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { ExportFormat, ExportRow } from "../web/src/history/exportText.ts"
import { pointWriter } from "../web/src/history/pointExport.ts"

/** The points as one file, as the app's `ExportConverters.convert` writes them. */
function convertPoints(format: ExportFormat, rows: ExportRow[], now = Date.now()): string {
  const writer = pointWriter(format, now)
  return writer.header + writer.rows(rows) + writer.footer()
}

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

// The app's pointFixture: the rows of its tripFixture and noteFixture, which wrote golden/export/points.*.
const ROWS: ExportRow[] = [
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
  }),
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
  }),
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

const FORMATS: ExportFormat[] = ["csv", "geojson", "gpx", "kml"]

for (const format of FORMATS) {
  test(`a ${format} export of every point is byte for byte the app's Data export, so tools read both alike`, () => {
    assert.equal(norm(convertPoints(format, ROWS)), norm(golden(`points.${format}`)))
  })

  test(`a ${format} export written page by page is the same file, so a whole history needn't be one string`, () => {
    const writer = pointWriter(format, 0)
    const paged =
      writer.header + writer.rows(ROWS.slice(0, 2)) + writer.rows([]) + writer.rows(ROWS.slice(2)) + writer.footer()
    assert.equal(paged, convertPoints(format, ROWS, 0))
  })
}

test("no points still give a file each tool opens", () => {
  assert.equal(convertPoints("csv", []).trim().split("\n").length, 1)
  assert.deepEqual(JSON.parse(convertPoints("geojson", [])).features, [])
  assert.match(convertPoints("gpx", []), /<\/gpx>\n$/)
  assert.match(convertPoints("kml", []), /<\/kml>\n$/)
})
