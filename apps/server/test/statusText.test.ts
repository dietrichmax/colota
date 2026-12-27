import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { Device } from "../web/src/api.ts"
import type { DeviceStatus } from "../web/src/history/deviceStatus.ts"
import {
  diagnosticsText,
  dotOf,
  isSilent,
  phoneLine,
  problemLine,
  problemsOf,
  unsentText
} from "../web/src/components/features/devices/statusText.ts"
import { dayOf } from "../web/src/utils/dates.ts"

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

test("the dot is green only while the recording phone called lately and said it is well, so nobody trusts a dead phone", () => {
  assert.equal(dotOf(phone, fine, NOW), "success")
  assert.equal(dotOf(silentFor(6 * 60 - 1), fine, NOW), "success")
  assert.equal(dotOf(silentFor(6 * 60), fine, NOW), undefined)
  assert.equal(dotOf(silentFor(24 * 60), fine, NOW), "warning")
  assert.equal(dotOf(phone, null, NOW), undefined, "a locked page knows nothing of it")
  assert.equal(dotOf(phone, unknown, NOW), undefined)
  assert.equal(dotOf({ ...phone, recording: false }, fine, NOW), undefined)
  assert.equal(dotOf(phone, { ...fine, locationOn: false }, NOW), "warning")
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

test("the list names the problem with the last contact in place of the server's line", () => {
  const [problem] = problemsOf(phone, { ...fine, batteryOptimized: true }, NOW)
  assert.equal(problemLine(problem, phone, NOW), "Battery optimization is on · last contact 2 min ago")
})

test("unsent points give the time alone today and the date before that", () => {
  const today = new Date(seconds(5) * 1000)
  const time = (at: Date) => at.toLocaleTimeString(undefined, { timeStyle: "short" })
  assert.equal(unsentText({ ...fine, unsent: 312, unsentSince: seconds(5) }, NOW), `312 since ${time(today)}`)
  const earlier = new Date(seconds(3 * 24 * 60) * 1000)
  assert.equal(
    unsentText({ ...fine, unsent: 4, unsentSince: seconds(3 * 24 * 60) }, NOW),
    `4 since ${dayOf(earlier.toISOString())} ${time(earlier)}`
  )
  assert.equal(unsentText(fine, NOW), "None")
  assert.equal(unsentText(unknown, NOW), null)
})

test("the phone's line adds model and Android version only when the phone said them", () => {
  assert.equal(phoneLine(phone, fine), `Pixel 7 · Android 16 · Paired on ${dayOf(phone.createdAt)}`)
  // The app pairs under the model's name, which the title already shows.
  assert.equal(phoneLine({ ...phone, name: "Pixel 7" }, fine), `Android 16 · Paired on ${dayOf(phone.createdAt)}`)
  assert.equal(phoneLine(phone, unknown), `Paired on ${dayOf(phone.createdAt)}`)
  assert.equal(phoneLine(phone, null), `Paired on ${dayOf(phone.createdAt)}`)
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
