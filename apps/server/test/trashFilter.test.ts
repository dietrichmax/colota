import assert from "node:assert/strict"
import { test } from "node:test"
import type { Point } from "../web/src/history/points.ts"
import { withoutTrash } from "../web/src/history/trash.ts"

const at = (iso: string, zoneName = "UTC") => ({ at: Date.parse(iso) / 1000, zoneName }) as Point
const LATER = "2026-04-01T00:00:00Z"

test("a point is trashed by its local date in its own zone, as the app and the phone's purge decide it", () => {
  const aucklandMorning = at("2026-03-09T20:00:00Z", "Pacific/Auckland")
  const berlinEvening = at("2026-03-09T20:00:00Z", "Europe/Berlin")

  const kept = withoutTrash(
    [aucklandMorning, berlinEvening],
    [{ from: "2026-03-10", to: "2026-03-10", trashedAt: LATER }]
  )

  assert.deepEqual(kept, [berlinEvening])
})

test("a range hides its first and last date and every date between, and nothing outside it", () => {
  const points = ["2026-03-01", "2026-03-02", "2026-03-04", "2026-03-05", "2026-03-06"].map((date) =>
    at(`${date}T12:00:00Z`)
  )

  const kept = withoutTrash(points, [
    { from: "2026-03-02", to: "2026-03-04", trashedAt: LATER },
    { from: "2026-03-06", to: "2026-03-06", trashedAt: LATER }
  ])

  assert.deepEqual(kept, [points[0], points[3]])
})

test("a trashed today fills again with what the phone records afterwards, so tracking isn't lost for the day", () => {
  const morning = at("2026-03-10T08:00:00Z")
  const afternoon = at("2026-03-10T15:00:00Z")

  const kept = withoutTrash(
    [morning, afternoon],
    [{ from: "2026-03-10", to: "2026-03-10", trashedAt: "2026-03-10T12:00:00.500Z" }]
  )

  assert.deepEqual(kept, [afternoon])
})
