import assert from "node:assert/strict"
import { test } from "node:test"
import { start } from "./phone.ts"

/** What Android's HttpURLConnection sends on every DELETE without a body. */
const ANDROID = { "content-type": "application/x-www-form-urlencoded", "content-length": "0" }

test("a phone's DELETE goes through with the form type Android names on every DELETE without a body", async (t) => {
  const server = await start(t)

  const unpair = await server.app.inject({
    method: "DELETE",
    url: "/v1/device",
    headers: { ...ANDROID, authorization: `Bearer ${server.token}` }
  })

  assert.equal(unpair.statusCode, 204)
})

test("a form body stays refused, and so does the form type on a browser route, since a form on another site posts it", async (t) => {
  const server = await start(t)

  const withBody = await server.app.inject({
    method: "DELETE",
    url: "/v1/device",
    headers: { authorization: `Bearer ${server.token}`, "content-type": "application/x-www-form-urlencoded" },
    payload: "a=1"
  })
  const fromBrowser = await server.app.inject({
    method: "DELETE",
    url: "/api/pairings",
    headers: ANDROID,
    cookies: { "__Host-session": server.session }
  })

  assert.deepEqual([withBody.statusCode, fromBrowser.statusCode], [415, 415])
})
