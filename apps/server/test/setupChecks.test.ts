import assert from "node:assert/strict"
import { test } from "node:test"
import { PHONE_BODY_BYTES } from "../src/routes/phone.ts"
import { PHONE_BODY_BYTES as BROWSER_BYTES, setupChecks } from "../web/src/setupChecks.ts"

const healthy = {
  origin: "https://colota.example.com",
  local: false,
  server: { proxy: "trusted" as const, database: "19.0", times: [0, 0] },
  clockOffsetMs: 0,
  upload: "ok" as const
}

const failedTitles = (input: Partial<typeof healthy> | object) =>
  setupChecks({ ...healthy, ...input })
    .filter((check) => check.ok === false)
    .map((check) => check.title)

test("a server behind a trusted HTTPS proxy with room for a phone's upload passes every check", () => {
  assert.deepEqual(failedTitles({}), [])
})

test("the browser checks the same upload size the server takes, so a proxy that passes lets phones through", () => {
  assert.equal(BROWSER_BYTES, PHONE_BODY_BYTES)
})

test("a proxy that isn't trusted gets the TRUST_PROXY line, with Docker's range for a Docker address", () => {
  const [proxy] = setupChecks({
    ...healthy,
    server: { ...healthy.server, proxy: "untrusted", proxyAddress: "172.18.0.1" }
  }).filter((check) => !check.ok)

  assert.equal(proxy.title, "Reverse proxy")
  assert.equal(proxy.fix?.code, "TRUST_PROXY=172.16.0.0/12", "a Docker address can change when the proxy is recreated")
  const [host] = setupChecks({
    ...healthy,
    server: { ...healthy.server, proxy: "untrusted", proxyAddress: "192.168.1.20" }
  }).filter((check) => check.ok === false)
  assert.equal(host.fix?.code, "TRUST_PROXY=192.168.1.20")
})

test("HTTPS without a forwarded address means a proxy that hides who connects; this computer alone needs none", () => {
  assert.deepEqual(failedTitles({ server: { ...healthy.server, proxy: "none" } }), ["Reverse proxy"])
  assert.deepEqual(
    failedTitles({ origin: "http://localhost:3000", local: true, server: { ...healthy.server, proxy: "none" } }),
    []
  )
})

test("an upload the proxy refuses or cuts off shows the nginx line; a refused check tells nothing either way", () => {
  for (const upload of ["tooLarge", "cutOff"] as const) {
    const [check] = setupChecks({ ...healthy, upload }).filter((check) => check.ok === false)
    assert.equal(check.fix?.code, "client_max_body_size 5m;")
  }
  for (const upload of ["limited", "failed"] as const) {
    const check = setupChecks({ ...healthy, upload }).find((check) => check.title === "Upload limit")!
    assert.deepEqual([check.ok, check.fix], [undefined, undefined])
  }
})

test("an old database and a clock more than five minutes off fail, a small difference doesn't", () => {
  assert.deepEqual(failedTitles({ server: { ...healthy.server, database: "15.8" } }), ["Database"])
  assert.deepEqual(failedTitles({ clockOffsetMs: 299_000 }), [])
  assert.deepEqual(failedTitles({ clockOffsetMs: 301_000 }), ["Server clock"])
})

test("every failed check says what it breaks, since the setup shows that sentence beside Continue anyway", () => {
  const failures = [
    { origin: "http://colota.example.com" },
    { server: { ...healthy.server, proxy: "none" } },
    { server: { ...healthy.server, proxy: "untrusted", proxyAddress: "192.168.1.20" } },
    { upload: "tooLarge" },
    { upload: "cutOff" },
    { server: { ...healthy.server, database: "15.8" } },
    { clockOffsetMs: 301_000 }
  ] as const
  for (const failure of failures) {
    const [check] = setupChecks({ ...healthy, ...failure }).filter((check) => check.ok === false)
    assert.ok(check.consequence, check.title)
  }
})
