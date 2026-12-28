import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { Device } from "../web/src/api/devices.ts"
import type { DeviceStatus } from "../web/src/history/deviceStatus.ts"
import { UNKNOWN } from "../web/src/history/points.ts"
import {
  appText,
  batteryText,
  diagnosticsText,
  isSilent,
  mayLackPoints,
  phoneState,
  problemsOf
} from "../web/src/components/features/devices/statusText.ts"

// Half past, so a few minutes before stays on the same date in every time zone.
const NOW = Date.UTC(2026, 11, 12, 12, 30)
const seconds = (minutesBefore: number) => NOW / 1000 - minutesBefore * 60

const phone: Device = {
  id: "p",
  name: "Anna's phone",
  createdAt: "2026-02-03T10:00:00.000Z",
  lastUsedAt: "2026-12-12T12:28:00.000Z",
  identity: null,
  lastDay: null,
  recording: true,
  mailWhenSilent: false,
  status: "…"
}

const fine: DeviceStatus = {
  sealed: seconds(5),
  model: "Pixel 7",
  android: "16",
  app: "1.23.0",
  tracking: true,
  locationOn: true,
  locationAlways: true,
  locationPrecise: true,
  batteryOptimized: false,
  unsent: 0,
  unsentSince: null
}

const unknown: DeviceStatus = {
  sealed: null,
  model: null,
  android: null,
  app: null,
  tracking: null,
  locationOn: null,
  locationAlways: null,
  locationPrecise: null,
  batteryOptimized: null,
  unsent: null,
  unsentSince: null
}

const silentFor = (minutes: number): Device => ({
  ...phone,
  lastUsedAt: new Date(NOW - minutes * 60_000).toISOString()
})
const titles = (device: Device, status: DeviceStatus | null) =>
  problemsOf(device, status, NOW).map((problem) => problem.title)

test("tracking off comes first, since nothing records then, and a phone that didn't say gets no warning", () => {
  const broken = { ...fine, tracking: false, locationOn: false, locationAlways: false, batteryOptimized: true }
  assert.deepEqual(titles(phone, broken), [
    "Tracking is off",
    "Location is off on the phone",
    "Location isn't allowed all the time",
    "Battery optimization is on"
  ])
  assert.deepEqual(titles(phone, fine), [])
  assert.deepEqual(titles(phone, unknown), [])
})

test("a phone that may only use the approximate location says so, unless the warning about all the time names the same setting", () => {
  assert.deepEqual(titles(phone, { ...fine, locationPrecise: false }), ["Only the approximate location is allowed"])
  assert.deepEqual(titles(phone, { ...fine, locationPrecise: false, locationAlways: false }), [
    "Location isn't allowed all the time"
  ])
})

test("a day without contact is a problem of the recording phone, also on a locked page, but not of one that said it stopped", () => {
  const quiet = silentFor(24 * 60)
  assert.equal(isSilent(silentFor(24 * 60 - 1), fine, NOW), false)
  assert.equal(isSilent(quiet, fine, NOW), true)
  assert.equal(isSilent(quiet, { ...fine, tracking: false }, NOW), false, "its unsent count still holds")
  assert.deepEqual(titles(quiet, null), ["No recent report"])
  assert.deepEqual(titles(quiet, { ...fine, batteryOptimized: true }), [
    "Battery optimization is on",
    "No recent report"
  ])
  assert.deepEqual(titles(quiet, { ...fine, tracking: false }), ["Tracking is off"])
  assert.deepEqual(titles({ ...quiet, recording: false }, fine), [])
  assert.deepEqual(titles({ ...phone, lastUsedAt: null }, null), [])
})

test("each warning links a heading that exists in the docs, so a renamed section doesn't leave a dead anchor", () => {
  const broken = { ...fine, tracking: false, locationOn: false, locationAlways: false, batteryOptimized: true }
  const reported = [...problemsOf(phone, broken, NOW), ...problemsOf(phone, { ...fine, locationPrecise: false }, NOW)]
  assert.equal(reported.length, 5)
  for (const { fix } of reported) {
    const [, page, anchor] = fix!.match(/^https:\/\/colota\.app\/docs\/guides\/([a-z-]+)\/#([a-z-]+)$/)!
    const markdown = readFileSync(new URL(`../../docs/docs/guides/${page}.md`, import.meta.url), "utf8")
    const anchors = [...markdown.matchAll(/^#{2,3} (.+)$/gm)].map(([, heading]) =>
      heading
        .toLowerCase()
        .replace(/[^a-z0-9 -]/g, "")
        .replace(/ /g, "-")
    )
    assert.ok(anchors.includes(anchor), `${fix} names no heading of ${page}.md`)
  }
})

test("a phone's line says it records, its last point and what it hasn't sent, so one look tells whether it is well", () => {
  assert.equal(phoneState(phone, fine, seconds(2), NOW), "Recording. Last point 2 min ago, everything sent.")
  assert.equal(
    phoneState(phone, { ...fine, unsent: 1 }, seconds(2), NOW),
    "Recording. Last point 2 min ago, 1 point not sent yet."
  )
  assert.equal(
    phoneState(phone, { ...fine, unsent: 1312 }, seconds(2), NOW),
    `Recording. Last point 2 min ago, ${(1312).toLocaleString()} points not sent yet.`
  )
  assert.equal(phoneState(phone, fine, undefined, NOW), "Recording. Last point …", "while the point opens")
})

test("without a point to show, as on a locked page, the phone's line falls back to its last contact", () => {
  assert.equal(phoneState(phone, null, null, NOW), "Recording. Last contact 2 min ago.")
  assert.equal(phoneState({ ...phone, recording: false }, null, null, NOW), "Last contact 2 min ago.")
  assert.equal(phoneState({ ...phone, recording: false, lastUsedAt: null }, null, null, NOW), "Not connected yet.")
})

test("a contact well after the last point is named, so a phone resting in a pause zone doesn't look dead", () => {
  assert.equal(
    phoneState(phone, fine, seconds(62), NOW),
    "Recording. Last point 1 h ago, last contact 2 min ago, everything sent."
  )
  assert.equal(phoneState(phone, fine, seconds(61), NOW), "Recording. Last point 1 h ago, everything sent.")
  assert.match(
    phoneState(silentFor(25 * 60), fine, seconds(27 * 60), NOW),
    /^Last point on .+, last contact on .+\.$/,
    "also when it went silent since"
  )
})

test("a silent phone or one with tracking or location off never reads as recording, so nobody trusts a dead phone", () => {
  const day = 24 * 60
  assert.equal(
    phoneState(silentFor(day), fine, seconds(60), NOW),
    "Last point 1 h ago.",
    "its unsent count is out of date"
  )
  assert.equal(
    phoneState(phone, { ...fine, tracking: false }, seconds(60), NOW),
    "Last point 1 h ago, everything sent."
  )
})

test("the battery reads as the phone stored it, and not at all when it stored none", () => {
  assert.equal(batteryText({ battery: 72, batteryStatus: 2 }), "72%, charging")
  assert.equal(batteryText({ battery: 100, batteryStatus: 3 }), "100%, full")
  assert.equal(batteryText({ battery: 18, batteryStatus: 1 }), "18%")
  assert.equal(batteryText({ battery: 18, batteryStatus: UNKNOWN }), "18%")
  assert.equal(batteryText({ battery: UNKNOWN, batteryStatus: 2 }), null)
})

test("the app row names what the phone said and is left out when it said nothing", () => {
  assert.equal(appText(fine), "Colota 1.23.0 on Android 16")
  assert.equal(appText({ ...fine, android: null }), "Colota 1.23.0")
  assert.equal(appText(unknown), null)
})

test("diagnostics carry the phone's state in UTC but not its name, so a user can paste them into a public report", () => {
  const status = { ...fine, sealed: 1796025900, batteryOptimized: true, unsent: 312, unsentSince: 1796025660 }
  const report = diagnosticsText(phone, status, "0.1.0")
  assert.equal(
    report,
    [
      "Colota Server 0.1.0",
      "Phone: Pixel 7, Android 16, Colota 1.23.0",
      "Status from: 2026-11-30T08:05:00.000Z",
      "Tracking: on",
      "Location: on",
      "Location all the time: yes",
      "Precise location: yes",
      "Battery optimization: on",
      "Unsent points: 312 since 2026-11-30T08:01:00.000Z",
      "Recording phone: yes",
      "Last contact: 2026-12-12T12:28:00.000Z"
    ].join("\n")
  )
  assert.ok(!report.includes(phone.name))
  assert.match(diagnosticsText(phone, unknown, "0.1.0"), /^Tracking: unknown$/m)
})

test("only days from a phone's last contact on can lack its points, so older history says nothing", () => {
  const quiet: Device = { ...phone, lastUsedAt: new Date(2026, 11, 10, 9, 30).toISOString() }
  const upTo = (to: string) => mayLackPoints(quiet, { from: "2026-12-07", to })
  assert.equal(upTo("2026-12-09"), false)
  assert.equal(upTo("2026-12-10"), true, "it may have recorded more after it called")
  assert.equal(upTo("2026-12-13"), true, "a week that reaches past the contact")
  assert.equal(mayLackPoints({ ...phone, lastUsedAt: null }, { from: "2026-12-07", to: "2026-12-13" }), false)
})
