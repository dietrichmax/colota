import assert from "node:assert/strict"
import { test } from "node:test"
import { buildApp } from "../src/app.ts"

test("GET /health tells a container check that the server is up", async (t) => {
  const app = buildApp()
  t.after(() => app.close())

  const res = await app.inject("/health")

  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json(), { status: "ok" })
})
