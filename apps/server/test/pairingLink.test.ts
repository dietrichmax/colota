import assert from "node:assert/strict"
import { test } from "node:test"
import { onlyThisComputer, pairingLink } from "../web/src/utils/pairingLink.ts"

test("the pairing link carries the server address encoded, so the app reads the scheme and port back unchanged", () => {
  const link = new URL(pairingLink("https://colota.example.com:8443", "AbC_12-x"))

  assert.equal(link.protocol, "colota:")
  assert.equal(link.host, "pair")
  assert.equal(link.searchParams.get("server"), "https://colota.example.com:8443")
  assert.equal(link.searchParams.get("code"), "AbC_12-x")
})

test("a loopback address can't go into a pairing link, since the phone would reach itself instead", () => {
  for (const host of ["localhost", "colota.localhost", "127.0.0.1", "127.1.2.3", "[::1]", "0.0.0.0"]) {
    assert.equal(onlyThisComputer(host), true, host)
  }
  for (const host of ["192.168.1.20", "colota.example.com", "[fd00::1]", "localhost.example.com"]) {
    assert.equal(onlyThisComputer(host), false, host)
  }
})
