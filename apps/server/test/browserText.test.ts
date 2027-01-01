import assert from "node:assert/strict"
import { test } from "node:test"
import type { BrowserSession } from "../web/src/api/account.ts"
import { browserName, browserStatus } from "../web/src/components/features/account/browserText.ts"
import { dayOf } from "../web/src/utils/dates.ts"

const NOW = Date.UTC(2026, 11, 5, 14)
const before = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

const browser = (fields: Partial<BrowserSession>): BrowserSession => ({
  id: "b",
  label: "Firefox on Linux",
  current: false,
  lastUsedAt: before(5),
  keptUntil: null,
  ...fields
})

test("a kept browser says until when, since that is when it asks to sign in again; another says on which day it was last used", () => {
  const until = new Date(NOW + 7 * 86_400_000).toISOString()

  assert.equal(browserStatus(browser({ keptUntil: until })), `Stays signed in until ${dayOf(until)}`)
  assert.equal(browserStatus(browser({})), `Last used on ${dayOf(before(5))}`)
  assert.equal(browserStatus(browser({ current: true })), "Firefox on Linux, asks for your password after a reload")
  assert.equal(
    browserStatus(browser({ current: true, keptUntil: until })),
    `Firefox on Linux, stays signed in until ${dayOf(until)}`
  )
})

test("this browser is named as such, and a browser without a label is still listed", () => {
  assert.equal(browserName(browser({ current: true })), "This browser")
  assert.equal(browserName(browser({})), "Firefox on Linux")
  assert.equal(browserName(browser({ label: null })), "Unknown browser")
  assert.equal(
    browserStatus(browser({ current: true, label: null })),
    "Unknown browser, asks for your password after a reload"
  )
})
