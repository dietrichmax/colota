import assert from "node:assert/strict"
import { test } from "node:test"
import { clock } from "../web/src/components/features/history/entryText.ts"
import { trashRows } from "../web/src/components/features/history/trashText.ts"
import { spanOf } from "../web/src/history/range.ts"
import type { TrashContent, TrashEntry } from "../web/src/history/trash.ts"
import { dayOf, longDate } from "../web/src/utils/dates.ts"

const TODAY = "2026-12-25"
const NOW = Date.parse("2026-12-25T12:00:00Z")
const PURGE = "2027-01-20T12:00:00Z"
const ZONE = "Pacific/Auckland"
/** 08:12 on 24 December in Auckland, where UTC has the 23rd. */
const MORNING = Date.parse("2026-12-23T19:12:00Z") / 1000

let ids = 0
const entry = (content: TrashContent | null, purgeAt = PURGE): TrashEntry => ({
  id: `id-${++ids}`,
  content,
  trashedAt: "2026-12-21T12:00:00Z",
  purgeAt
})
const point = (at: number, purgeAt?: string) =>
  entry({ kind: "point", zone: ZONE, ranges: [[at, at]], points: 1 }, purgeAt)

test("each entry says what it is, when it was where the phone was, and when it goes for good", () => {
  const rows = trashRows(
    [
      entry({ kind: "trip", zone: ZONE, ranges: [[MORNING, MORNING + 1680]], points: 1234 }),
      entry({
        kind: "span",
        zone: ZONE,
        ranges: [
          [MORNING, MORNING + 60],
          [MORNING + 600, MORNING + 900]
        ],
        points: 9
      }),
      entry({ kind: "days", from: "2026-12-24", to: "2026-12-24", points: 1 }),
      point(MORNING)
    ],
    NOW,
    TODAY
  )

  const date = spanOf({ from: "2026-12-24", to: "2026-12-24" }, TODAY)
  const time = (at: number) => clock(at, ZONE)
  const goes = `Deleted for good on ${dayOf(PURGE)}`
  assert.deepEqual(
    rows.map(({ kind, title, status }) => [kind, title, status]),
    [
      [
        "trip",
        `Trip · ${date}, ${time(MORNING)}–${time(MORNING + 1680)}`,
        `${(1234).toLocaleString()} points · ${goes}`
      ],
      ["span", `Time span · ${date}, ${time(MORNING)}–${time(MORNING + 900)}`, `9 points · ${goes}`],
      ["days", longDate("2026-12-24"), `1 point · ${goes}`],
      ["point", `Point · ${date}, ${time(MORNING)}`, goes]
    ]
  )
})

test("single points of one date that go on the same day share a row, which restores all of them", () => {
  const near = [point(MORNING), point(MORNING + 60)]
  const nextDay = point(MORNING + 86_400)
  const goesLater = point(MORNING + 120, "2027-01-22T12:00:00Z")
  const due = point(MORNING + 180, "2026-12-25T11:59:00Z")
  const third = point(MORNING + 240)

  const rows = trashRows([near[0], nextDay, near[1], goesLater, due, third], NOW, TODAY)

  assert.deepEqual(
    rows.map((row) => [row.ids, row.due]),
    [
      [[near[0].id, near[1].id, third.id], false],
      [[nextDay.id], false],
      [[goesLater.id], false],
      [[due.id], true]
    ]
  )
  assert.equal(rows[0].title, `3 points · ${spanOf({ from: "2026-12-24", to: "2026-12-24" }, TODAY)}`)
  assert.equal(rows[3].status, "Waiting for your phone to delete it")
})

test("an entry that doesn't open still shows and can be restored, and one from a zone this browser doesn't know too", () => {
  const unreadable = entry(null)
  const elsewhere = entry({ kind: "trip", zone: "Mars/Olympus", ranges: [[MORNING, MORNING + 60]], points: 2 })

  const [first, second] = trashRows([unreadable, elsewhere], NOW, TODAY)

  assert.deepEqual([first.kind, first.ids, first.due], [null, [unreadable.id], false])
  assert.equal(first.status, "Its points still show", "no phone deletes them, so no date")
  assert.ok(second.title.includes(clock(MORNING, "UTC")))
})

test("times in any order, as FORMATS.md allows, show from the first to the last", () => {
  const ranges: [number, number][] = [
    [MORNING + 600, MORNING + 900],
    [MORNING, MORNING + 60]
  ]

  const [row] = trashRows([entry({ kind: "span", zone: ZONE, ranges, points: 9 })], NOW, TODAY)

  assert.ok(row.title.endsWith(`${clock(MORNING, ZONE)}–${clock(MORNING + 900, ZONE)}`), row.title)
})
