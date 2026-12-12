import assert from "node:assert/strict"
import { test } from "node:test"
import type { BrowserSession, Device } from "../web/src/api.ts"
import {
  browserName,
  batteryText,
  browserStatus,
  contactText,
  phoneStatus
} from "../web/src/components/features/devices/accessText.ts"
import { ago, dayOf } from "../web/src/utils/dates.ts"
import { UNKNOWN } from "../web/src/history/points.ts"

const NOW = Date.UTC(2026, 11, 5, 14)
const before = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const phone = (fields: Partial<Device>): Device => ({
  id: "p",
  name: "Pixel 7",
  createdAt: before(60 * 24 * 30),
  lastUsedAt: null,
  identity: null,
  lastDay: null,
  recording: false,
  mailWhenSilent: false,
  status: null,
  ...fields
})

const browser = (fields: Partial<BrowserSession>): BrowserSession => ({
  id: "b",
  label: "Firefox on Linux",
  current: false,
  lastUsedAt: before(5),
  keptUntil: null,
  ...fields
})

test("the last contact reads in minutes and hours within a day, then as a date", () => {
  assert.equal(ago(before(0), NOW), "just now")
  assert.equal(ago(before(-3), NOW), "just now", "a browser clock behind the server's doesn't say in 3 min")
  assert.equal(ago(before(2), NOW), "2 min ago")
  assert.equal(ago(before(100), NOW), "1 h ago")
  assert.equal(ago(before(60 * 30), NOW), `on ${dayOf(before(60 * 30))}`)
})

test("a phone says whether it records and when it last called, or that it never did", () => {
  assert.equal(
    phoneStatus(phone({ recording: true, lastUsedAt: before(2) }), NOW),
    "Records your history · last contact 2 min ago"
  )
  assert.equal(phoneStatus(phone({ lastUsedAt: before(2) }), NOW), "Last contact 2 min ago")
  assert.equal(phoneStatus(phone({}), NOW), `Paired ${dayOf(before(60 * 24 * 30))} · not connected yet`)
})

test("a phone's detail says when the server last heard from it, or that it never did", () => {
  assert.equal(contactText(phone({ lastUsedAt: before(2) }), NOW), "Last contact 2 min ago")
  assert.equal(contactText(phone({}), NOW), "Not connected yet")
})

test("the battery reads as the phone stored it, and not at all when it stored none", () => {
  assert.equal(batteryText({ battery: 72, batteryStatus: 2 }), "72%, charging")
  assert.equal(batteryText({ battery: 100, batteryStatus: 3 }), "100%, full")
  assert.equal(batteryText({ battery: 18, batteryStatus: 1 }), "18%")
  assert.equal(batteryText({ battery: 18, batteryStatus: UNKNOWN }), "18%")
  assert.equal(batteryText({ battery: UNKNOWN, batteryStatus: 2 }), null)
})

test("a kept browser says until when, since that is when it locks by itself; another says on which day it was last used", () => {
  const until = new Date(NOW + 7 * 86_400_000).toISOString()

  assert.equal(browserStatus(browser({ keptUntil: until })), `Kept unlocked until ${dayOf(until)}`)
  assert.equal(browserStatus(browser({})), `Last used on ${dayOf(before(5))}`)
  assert.equal(browserStatus(browser({ current: true })), "Firefox on Linux · unlocks with your password")
  assert.equal(
    browserStatus(browser({ current: true, keptUntil: until })),
    `Firefox on Linux · kept unlocked until ${dayOf(until)}`
  )
})

test("this browser is named as such, and a browser without a label is still listed", () => {
  assert.equal(browserName(browser({ current: true })), "This browser")
  assert.equal(browserName(browser({})), "Firefox on Linux")
  assert.equal(browserName(browser({ label: null })), "Unknown browser")
  assert.equal(browserStatus(browser({ current: true, label: null })), "Unknown browser · unlocks with your password")
})
