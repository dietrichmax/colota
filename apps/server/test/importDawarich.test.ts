import assert from "node:assert/strict"
import { test } from "node:test"
import { NotDawarich, openExport, readPoint, readPoints } from "../web/src/import/dawarich.ts"
import { zipEntries } from "../web/src/import/zip.ts"
import { zipOf } from "./zip.ts"

const NOW = Date.UTC(2026, 11, 10) / 1000
const line = (fields: Record<string, unknown>) =>
  JSON.stringify({ timestamp: 1_700_000_000, latitude: 48.1, longitude: 11.5, ...fields })

test("a point keeps what the history can hold, in its units, and Dawarich's unknowns become unknown", () => {
  assert.deepEqual(
    readPoint(
      line({ timestamp: "1700000000.7", accuracy: 12, altitude: "-3.5", course: 90, battery: 80, battery_status: 2 }),
      NOW
    ),
    {
      at: 1_700_000_000,
      lat: 48.1,
      lon: 11.5,
      accuracy: 12,
      altitude: -3.5,
      bearing: 90,
      battery: 80,
      batteryStatus: 2
    }
  )
  assert.deepEqual(readPoint(line({ accuracy: -1, course: 400, battery: 101, battery_status: 0 }), NOW), {
    at: 1_700_000_000,
    lat: 48.1,
    lon: 11.5,
    accuracy: null,
    altitude: null,
    bearing: null,
    battery: null,
    batteryStatus: null
  })
})

test("a line the history can't place is skipped instead of stored at a wrong time or spot", () => {
  for (const skipped of [
    "not json",
    "[]",
    line({ timestamp: null }),
    line({ latitude: 91 }),
    line({ longitude: "" }),
    line({ timestamp: Date.UTC(1999, 11, 31) / 1000 }),
    line({ timestamp: NOW + 6 * 60 })
  ]) {
    assert.equal(readPoint(skipped, NOW), null, skipped)
  }
  assert.ok(readPoint(line({ timestamp: NOW + 4 * 60 }), NOW), "a phone clock a little ahead still counts")
})

test("only a ZIP with Dawarich's manifest opens, and its points files come in name order", async () => {
  const exported = zipOf([
    { name: "manifest.json", text: JSON.stringify({ format_version: "1.0" }) },
    { name: "points/2024-02.jsonl", text: "" },
    { name: "points/2024-01.jsonl", text: "" },
    { name: "visits.jsonl", text: "" }
  ])

  assert.deepEqual(
    (await openExport(exported)).map((entry) => entry.name),
    ["points/2024-01.jsonl", "points/2024-02.jsonl"]
  )
  await assert.rejects(openExport(zipOf([{ name: "manifest.json", text: "{}" }])), NotDawarich)
  await assert.rejects(openExport(zipOf([{ name: "points/a.jsonl", text: line({}) }])), NotDawarich)
  await assert.rejects(openExport(new Blob([line({})])), NotDawarich)
})

test("a points file gives its points and counts the lines it skipped, blank lines not among them", async () => {
  const file = zipOf([{ name: "points/a.jsonl", text: [line({}), "", line({ latitude: 200 }), line({})].join("\n") }])
  const [entry] = await zipEntries(file)

  const read = await readPoints(file, entry, NOW)

  assert.equal(read.points.length, 2)
  assert.equal(read.skipped, 1)
})
