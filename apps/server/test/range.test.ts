import assert from "node:assert/strict"
import { test } from "node:test"
import {
  datesOf,
  weekNumber,
  anchorOf,
  daysSoFar,
  presetOf,
  presetRange,
  rangeAround,
  rangeName,
  spanOf,
  spanRange,
  stepLabel,
  stepRange,
  startOfWeek,
  unitOf
} from "../web/src/history/range.ts"

// A Sunday, so the week and the last 7 days are the same days.
const SUNDAY = "2026-12-06"

test("a week starts on Monday, as in the app, so this week means the same days on phone and browser", () => {
  assert.equal(startOfWeek(SUNDAY), "2026-11-30")
  assert.equal(startOfWeek("2026-11-30"), "2026-11-30")
  assert.deepEqual(presetRange("thisWeek", SUNDAY), { from: "2026-11-30", to: SUNDAY })
  assert.deepEqual(presetRange("lastWeek", "2026-01-01"), { from: "2025-12-22", to: "2025-12-28" })
})

test("the presets cover whole months, with February in a leap year and the turn of the year", () => {
  assert.deepEqual(presetRange("thisMonth", "2028-02-10"), { from: "2028-02-01", to: "2028-02-29" })
  assert.deepEqual(presetRange("lastMonth", "2027-01-15"), { from: "2026-12-01", to: "2026-12-31" })
  assert.deepEqual(presetRange("lastMonth", "2026-03-31"), { from: "2026-02-01", to: "2026-02-28" })
  assert.deepEqual(presetRange("last7", "2026-03-02"), { from: "2026-02-24", to: "2026-03-02" })
})

test("a picked preset keeps its name, so Last 7 days on a Sunday isn't marked as This week", () => {
  assert.equal(presetOf({ ...presetRange("last7", SUNDAY), preset: "last7" }, SUNDAY), "last7")
  assert.equal(presetOf({ ...presetRange("thisWeek", SUNDAY), preset: "thisWeek" }, SUNDAY), "thisWeek")
  assert.match(rangeName({ ...presetRange("last7", SUNDAY), preset: "last7" }, SUNDAY), /^Last 7 days · /)
})

test("dates reached without a preset, or a preset that no longer fits them, take the first preset that does", () => {
  assert.equal(presetOf(presetRange("last7", SUNDAY), SUNDAY), "thisWeek")
  assert.equal(presetOf({ ...presetRange("last7", SUNDAY), preset: "last7" }, "2026-12-07"), "lastWeek")
  assert.equal(presetOf(presetRange("last7", "2026-12-03"), "2026-12-03"), "last7")
  assert.equal(presetOf({ from: "2026-11-02", to: "2026-11-05" }, SUNDAY), null)
})

test("an empty week or month offers the week or month around the nearest points, so the kind of range stays", () => {
  assert.deepEqual(rangeAround({ from: "2026-11-30", to: SUNDAY }, "2026-11-18"), {
    from: "2026-11-16",
    to: "2026-11-22"
  })
  assert.deepEqual(rangeAround({ from: "2026-12-01", to: "2026-12-31" }, "2026-10-09"), {
    from: "2026-10-01",
    to: "2026-10-31"
  })
  assert.deepEqual(rangeAround({ from: SUNDAY, to: SUNDAY }, "2026-11-18"), { from: "2026-11-18", to: "2026-11-18" })
  assert.deepEqual(rangeAround({ from: "2026-11-02", to: "2026-11-11" }, "2026-10-09"), {
    from: "2026-10-09",
    to: "2026-10-09"
  })
})

test("the arrows keep the kind of range: a week steps by a week, a month by a whole month, a custom range by its length", () => {
  assert.deepEqual(stepRange({ from: "2026-11-30", to: SUNDAY }, -1), { from: "2026-11-23", to: "2026-11-29" })
  assert.deepEqual(stepRange({ from: "2026-03-01", to: "2026-03-31" }, -1), { from: "2026-02-01", to: "2026-02-28" })
  assert.deepEqual(stepRange({ from: "2026-02-01", to: "2026-02-28" }, 1), { from: "2026-03-01", to: "2026-03-31" })
  assert.deepEqual(stepRange({ from: "2026-11-02", to: "2026-11-11" }, 1), { from: "2026-11-12", to: "2026-11-21" })
  assert.deepEqual(stepRange({ from: SUNDAY, to: SUNDAY }, 1), { from: "2026-12-07", to: "2026-12-07" })
  assert.equal(stepLabel({ from: "2026-11-02", to: "2026-11-11" }, -1), "Previous 10 days")
  assert.equal(stepLabel({ from: "2026-03-01", to: "2026-03-31" }, 1), "Next month")
})

test("active days count only the days up to today, so this month isn't measured against days still to come", () => {
  assert.equal(daysSoFar(presetRange("thisMonth", SUNDAY), SUNDAY), 6)
  assert.equal(daysSoFar(presetRange("lastMonth", SUNDAY), SUNDAY), 30)
  assert.equal(daysSoFar({ from: "2026-12-07", to: "2026-12-09" }, SUNDAY), 0)
})

test("the picker names a preset with its dates, and a range no preset gives by its dates alone", () => {
  assert.match(rangeName(presetRange("thisWeek", SUNDAY), SUNDAY), /^This week · /)
  assert.match(rangeName(presetRange("lastMonth", SUNDAY), SUNDAY), /^Last month · /)
  assert.doesNotMatch(rangeName({ from: "2026-11-02", to: "2026-11-05" }, SUNDAY), /·/)
})

test("a span names the year only when it leaves this one, so dates of last year aren't read as this year's", () => {
  assert.doesNotMatch(spanOf({ from: "2026-11-02", to: "2026-11-05" }, SUNDAY), /2026/)
  const turn = spanOf({ from: "2025-12-29", to: "2026-01-04" }, SUNDAY)
  assert.match(turn, /2025/)
  assert.match(turn, /2026/)
  assert.match(spanOf({ from: "2025-03-01", to: "2025-03-31" }, SUNDAY), /2025/)
  assert.doesNotMatch(spanOf({ from: "2025-03-01", to: "2025-03-31" }, SUNDAY), / - /)
})

test("the picker's dates always carry the year, a month or year stands without days", () => {
  assert.match(datesOf({ from: "2026-11-02", to: "2026-11-05" }), /2026/)
  const turn = datesOf({ from: "2025-12-29", to: "2026-01-04" })
  assert.match(turn, /2025/)
  assert.match(turn, /2026/)
  assert.doesNotMatch(datesOf({ from: "2026-11-01", to: "2026-11-30" }), /30/)
  assert.equal(datesOf({ from: "2026-01-01", to: "2026-12-31" }), "2026")
})

test("a week is numbered as ISO calendars do, by the year that holds its Thursday", () => {
  assert.equal(weekNumber("2026-12-07"), 50)
  assert.equal(weekNumber("2025-12-29"), 1)
  assert.equal(weekNumber("2026-12-28"), 53)
  assert.equal(weekNumber("2027-01-03"), 53)
  assert.equal(weekNumber("2027-01-04"), 1)
})

test("the span switch keeps the date in view: Week opens the week around it, Month the month, Day the day itself", () => {
  assert.deepEqual(spanRange("week", "2026-11-18"), { from: "2026-11-16", to: "2026-11-22" })
  assert.deepEqual(spanRange("month", "2028-02-10"), { from: "2028-02-01", to: "2028-02-29" })
  assert.deepEqual(spanRange("day", "2026-11-18"), { from: "2026-11-18", to: "2026-11-18" })
})

test("switching span keeps the day picked in a range, else today while the range holds it, else the range's last day", () => {
  const thisMonth = { from: "2026-12-01", to: "2026-12-31" }
  assert.equal(anchorOf(thisMonth, SUNDAY, "2026-12-02"), "2026-12-02")
  assert.equal(anchorOf(thisMonth, SUNDAY, null), SUNDAY)
  assert.equal(anchorOf({ from: "2026-10-01", to: "2026-10-31" }, SUNDAY, null), "2026-10-31")
})

test("a year is the whole calendar year: Year opens the one around the date, the arrows step a year, the pill names it", () => {
  const year = spanRange("year", "2026-11-18")

  assert.deepEqual(year, { from: "2026-01-01", to: "2026-12-31" })
  assert.deepEqual(stepRange(year, -1), { from: "2025-01-01", to: "2025-12-31" })
  assert.deepEqual(stepRange({ from: "2028-01-01", to: "2028-12-31" }, 1), { from: "2029-01-01", to: "2029-12-31" })
  assert.equal(spanOf(year, SUNDAY), "2026")
  assert.equal(stepLabel(year, 1), "Next year")
  assert.deepEqual(rangeAround(year, "2025-03-04"), { from: "2025-01-01", to: "2025-12-31" })
  assert.equal(unitOf({ from: "2026-01-01", to: "2026-12-30" }), "days")
})
