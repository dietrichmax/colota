import assert from "node:assert/strict"
import { test } from "node:test"
import { type Account, ResponseError } from "../web/src/api.ts"
import type { LocalDay } from "../web/src/history/day.ts"
import { loadDay, nearestDates } from "../web/src/history/dayState.ts"
import { localDate, type Point } from "../web/src/history/points.ts"

const TODAY = "2026-11-30"
const utcDay = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000

const account = (firstDay: number | null, lastDay: number | null): Account => ({
  account: "a",
  cards: [],
  firstDay,
  lastDay,
  unlockable: true
})
const empty: LocalDay = { points: [], unreadable: 0 }
const never = () => Promise.reject(new Error("not asked"))

/** Follows the offered steps from `date` as a user would, and returns the first date with points. */
function walk(date: string, toward: "earlier" | "later", withPoints: string, firstDay: number, lastDay: number) {
  const seen = [date]
  while (date !== withPoints) {
    const next = nearestDates(date, TODAY, firstDay, lastDay)[toward]
    assert.ok(next, `no step from ${date}, after ${seen.join(", ")}`)
    date = next
    seen.push(date)
  }
  return seen
}

test("a day with points reads nothing else, so paging through recorded days costs one read each", async () => {
  const day: LocalDay = { points: [{ at: 1 } as Point], unreadable: 0 }

  const state = await loadDay("2026-11-22", TODAY, { points: async () => day, account: never })

  assert.deepEqual(state, { kind: "points", day })
})

test("an account without stored points says so instead of calling one day empty, so the page can offer a phone", async () => {
  const state = await loadDay("2026-11-22", TODAY, {
    points: async () => empty,
    account: async () => account(null, null)
  })

  assert.deepEqual(state, { kind: "none" })
})

test("an empty day keeps its unreadable count and gets the steps toward the account's points", async () => {
  const last = utcDay("2026-11-20")
  const state = await loadDay("2026-11-25", TODAY, {
    points: async () => ({ points: [], unreadable: 2 }),
    account: async () => account(last - 30, last)
  })

  assert.deepEqual(state, { kind: "empty", unreadable: 2, earlier: "2026-11-21", later: null })
})

test("an evening in New York sits on the UTC day after it, and the steps back still reach it", () => {
  const evening = { at: Date.UTC(2026, 10, 22, 1) / 1000, zoneName: "America/New_York" } as Point
  const day = utcDay("2026-11-22")

  assert.equal(localDate(evening), "2026-11-21")
  assert.equal(nearestDates("2026-11-22", TODAY, day - 10, day).earlier, "2026-11-21")
  assert.deepEqual(walk("2026-11-26", "earlier", "2026-11-21", day, day), [
    "2026-11-26",
    "2026-11-23",
    "2026-11-22",
    "2026-11-21"
  ])
})

test("a morning in Sydney sits on the UTC day before it, and the steps forward still reach it", () => {
  const morning = { at: Date.UTC(2026, 10, 22, 22) / 1000, zoneName: "Australia/Sydney" } as Point
  const day = utcDay("2026-11-22")

  assert.equal(localDate(morning), "2026-11-23")
  assert.equal(nearestDates("2026-11-22", TODAY, day - 10, day).later, "2026-11-23")
  assert.deepEqual(walk("2026-11-18", "later", "2026-11-23", day, day), [
    "2026-11-18",
    "2026-11-21",
    "2026-11-22",
    "2026-11-23"
  ])
})

test("an empty day between the first and last points offers no step, since the account can't say where the gap ends", () => {
  assert.deepEqual(nearestDates("2026-11-15", TODAY, utcDay("2026-11-01"), utcDay("2026-11-28")), {
    earlier: null,
    later: null
  })
})

test("a step forward never goes past today, and today has none", () => {
  const tomorrow = utcDay("2026-12-01")

  assert.deepEqual(nearestDates("2026-11-20", TODAY, tomorrow, tomorrow), { earlier: null, later: TODAY })
  assert.deepEqual(nearestDates(TODAY, TODAY, tomorrow, tomorrow), { earlier: null, later: null })
})

test("a failed read keeps the status and a limit's wait, so the page can name them, and a lost connection has none", async (t) => {
  t.mock.method(Date, "now", () => 1_000)
  const limit = new Response(null, { status: 429, headers: { "retry-after": "120" } })
  const limited = await loadDay("2026-11-22", TODAY, {
    points: () => Promise.reject(new ResponseError("/api/days", limit)),
    account: never
  })
  const lost = await loadDay("2026-11-22", TODAY, {
    points: async () => empty,
    account: () => Promise.reject(new TypeError("Failed to fetch"))
  })

  assert.deepEqual(limited, {
    kind: "failed",
    status: 429,
    retryAfterSeconds: 120,
    at: 1_000,
    detail: "/api/days answered 429"
  })
  assert.deepEqual(lost, {
    kind: "failed",
    status: null,
    retryAfterSeconds: null,
    at: 1_000,
    detail: "Failed to fetch"
  })
})
