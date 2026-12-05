import assert from "node:assert/strict"
import { test } from "node:test"
import { failureText } from "../web/src/components/dayStatusText.ts"

const AT = Date.UTC(2026, 10, 24, 13, 2)
const time = new Date(AT).toLocaleTimeString(undefined, { timeStyle: "short" })

test("a refused load names the status and the time, so whoever runs the server can find it in the log", () => {
  const text = failureText({ status: 500, retryAfterSeconds: null, at: AT })

  assert.match(text, new RegExp(`^The server answered with an error \\(500\\) at ${time}\\.`))
  assert.match(text, /server log/)
})

test("a limited load says how long to wait, since the server log has nothing to fix", () => {
  assert.equal(
    failureText({ status: 429, retryAfterSeconds: 61, at: AT }),
    "This browser read your history too often. Try again in 2 minutes."
  )
  assert.match(failureText({ status: 429, retryAfterSeconds: 30, at: AT }), /Try again in a minute\.$/)
})

test("a load without an answer blames the connection, since the server's log has nothing to show", () => {
  assert.equal(
    failureText({ status: null, retryAfterSeconds: null, at: AT }),
    `The server couldn't be reached at ${time}. Check your connection and try again.`
  )
})
