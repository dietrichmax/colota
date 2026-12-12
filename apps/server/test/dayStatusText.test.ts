import assert from "node:assert/strict"
import { test } from "node:test"
import { failureReport, failureText } from "../web/src/components/features/history/dayStatusText.ts"

const AT = Date.UTC(2026, 10, 24, 13, 2)
const time = new Date(AT).toLocaleTimeString(undefined, { timeStyle: "short" })
const failure = {
  status: 500,
  retryAfterSeconds: null,
  at: AT,
  request: "GET /api/days",
  problem: {},
  errorName: null
}

test("a refused load names the status and the time, so whoever runs the server can find it in the log", () => {
  const text = failureText(failure)

  assert.match(text, new RegExp(`^The server returned an error \\(500\\) at ${time}\\.`))
  assert.match(text, /server log/)
})

test("a limited load says how long to wait, since the server log has nothing to fix", () => {
  assert.equal(
    failureText({ ...failure, status: 429, retryAfterSeconds: 61 }),
    "This browser read your history too often. Try again in 2 minutes."
  )
  assert.match(failureText({ ...failure, status: 429, retryAfterSeconds: 30 }), /Try again in a minute\.$/)
})

test("only a load without a response blames the connection; an unreadable response doesn't", () => {
  assert.equal(
    failureText({ ...failure, status: null }),
    `The server couldn't be reached at ${time}. Check your connection and try again.`
  )
  const unreadable = failureText({ ...failure, status: 200, errorName: "SyntaxError" })
  assert.doesNotMatch(unreadable, /reached/)
  assert.match(unreadable, /couldn't be read/)
})

test("the error report names the request, the status, the error ID that starts the server's log line and the UTC time", () => {
  const refused = {
    ...failure,
    problem: { title: "Internal Server Error", detail: "The database is not reachable", errorId: "0a1b2c3d" }
  }

  assert.equal(
    failureReport(refused, "0.1.0"),
    [
      "Request: GET /api/days",
      "Status: 500 Internal Server Error",
      "Server response: The database is not reachable",
      "Error ID: 0a1b2c3d",
      "Time (UTC): 2026-11-24 13:02:00",
      "Server version: 0.1.0"
    ].join("\n")
  )
  const full = failureReport({ ...failure, status: 507, problem: { title: "Insufficient Storage" } }, "0.1.0")
  assert.match(full, /^Status: 507 Insufficient Storage$/m)
})

test("a 200 response that couldn't be used reports its status and the error's name, never its message", () => {
  assert.equal(
    failureReport({ ...failure, status: 200, errorName: "SyntaxError" }, "0.1.0"),
    [
      "Request: GET /api/days",
      "Status: 200 OK",
      "Error: SyntaxError",
      "Time (UTC): 2026-11-24 13:02:00",
      "Server version: 0.1.0"
    ].join("\n")
  )
})

test("a report without a response says so, since the server has no log line for it", () => {
  assert.equal(
    failureReport({ ...failure, status: null }, "0.1.0"),
    [
      "Request: GET /api/days",
      "Status: no response (network error)",
      "Time (UTC): 2026-11-24 13:02:00",
      "Server version: 0.1.0"
    ].join("\n")
  )
})
