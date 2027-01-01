import { test, afterEach, mock } from "node:test"
import assert from "node:assert/strict"
import { loadTargets } from "../src/targets"

function clearTargetEnv() {
  for (const k of Object.keys(process.env)) if (k.startsWith("TARGET_")) delete process.env[k]
}
afterEach(clearTargetEnv)

test("loads consecutive targets and stops at the first gap", () => {
  process.env.TARGET_1_URL = "http://a"
  process.env.TARGET_1_TYPE = "owntracks"
  process.env.TARGET_3_URL = "http://c" // no TARGET_2 -> this must be ignored
  const t = loadTargets()
  assert.equal(t.length, 1)
  assert.equal(t[0].url, "http://a")
  assert.equal(t[0].type, "owntracks")
})

test("loads every consecutive target, however many there are", () => {
  for (let i = 1; i <= 50; i++) process.env[`TARGET_${i}_URL`] = `http://host-${i}`
  process.env.TARGET_52_URL = "http://host-52" // no TARGET_51 -> this must be ignored
  const t = loadTargets()
  assert.equal(t.length, 50)
  assert.equal(t[49].url, "http://host-50")
})

test("invalid type falls back to raw", () => {
  process.env.TARGET_1_URL = "http://a"
  process.env.TARGET_1_TYPE = "bogus"
  assert.equal(loadTargets()[0].type, "raw")
})

test("skips a target with an invalid URL", () => {
  process.env.TARGET_1_URL = "not-a-url"
  assert.equal(loadTargets().length, 0)
})

test("a skipped target doesn't shift the numbers after it", () => {
  // /health shows this number, and it has to match the .env
  process.env.TARGET_1_URL = "http://a"
  process.env.TARGET_2_URL = "not-a-url"
  process.env.TARGET_3_URL = "http://c"
  assert.deepEqual(
    loadTargets().map((t) => t.n),
    [1, 3]
  )
})

test("skips a target with credentials in the URL", () => {
  // fetch() rejects these, so loading one would only produce a target that never sends
  process.env.TARGET_1_URL = "https://admin:hunter2@geopulse.example.com/api/colota"
  assert.equal(loadTargets().length, 0)

  clearTargetEnv()
  process.env.TARGET_1_URL = "https://admin@geopulse.example.com/api/colota"
  assert.equal(loadTargets().length, 0)
})

test("skips a target whose AUTH cannot go into a header, without printing it", () => {
  // fetch refuses the header on every send and quotes the value in its error, which would reach the log
  const warn = mock.method(console, "warn", () => {})
  try {
    for (const auth of ["Bearer top\nsecret", "Bearer secret-€"]) {
      clearTargetEnv()
      process.env.TARGET_1_URL = "http://a"
      process.env.TARGET_1_AUTH = auth
      assert.equal(loadTargets().length, 0, JSON.stringify(auth))
    }
    assert.doesNotMatch(warn.mock.calls.map((c) => c.arguments.join(" ")).join("\n"), /secret/)
  } finally {
    warn.mock.restore()
  }
})

test("loads an AUTH with a line break at its end, which fetch strips", () => {
  process.env.TARGET_1_URL = "http://a"
  process.env.TARGET_1_AUTH = "Bearer xyz\n"
  assert.equal(loadTargets().length, 1)
})

test("parses batchMode=latest and ignores invalid values", () => {
  process.env.TARGET_1_URL = "http://a"
  process.env.TARGET_1_BATCH_MODE = "latest"
  assert.equal(loadTargets()[0].batchMode, "latest")

  clearTargetEnv()
  process.env.TARGET_1_URL = "http://a"
  process.env.TARGET_1_BATCH_MODE = "bogus"
  assert.equal(loadTargets()[0].batchMode, undefined)
})

test("parses split overrides as numbers", () => {
  process.env.TARGET_1_URL = "http://a"
  process.env.TARGET_1_SPLIT_CONCURRENCY = "3"
  process.env.TARGET_1_SPLIT_DELAY_MS = "250"
  const t = loadTargets()[0]
  assert.equal(t.splitConcurrency, 3)
  assert.equal(t.splitDelayMs, 250)
})
