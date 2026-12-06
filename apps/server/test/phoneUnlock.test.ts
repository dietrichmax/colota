import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { ml_kem768_x25519 as xwing } from "@noble/post-quantum/hybrid.js"
import { fromBase64 } from "../web/src/history/bytes.ts"
import { codeText, newPhoneCode, openPhoneAnswer } from "../web/src/history/phoneUnlock.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v1.json", import.meta.url), "utf8"))
const { unlock } = fixture
const recovery = fromBase64(fixture.keys.recovery.public)
const browser = xwing.keygen(fromBase64(unlock.browser.seed))
const code = (id = unlock.id) => ({ id, text: "", secretKey: browser.secretKey.slice() })

test("the browser opens the phone's answer in fixtures/server and gets the account's recovery key", async () => {
  assert.deepEqual(browser.publicKey, fromBase64(unlock.browser.public))
  assert.equal(codeText(unlock.id, browser.publicKey), unlock.code)

  const opened = await openPhoneAnswer(code(), unlock.sealed, recovery)
  assert.deepEqual(opened, xwing.keygen(fromBase64(fixture.keys.recovery.seed)).secretKey)
})

test("an id from the server can't add a key to the link, so the phone still checks the browser's own key", () => {
  const link = new URL(codeText("x&key=AAAA", browser.publicKey))

  assert.equal(link.searchParams.get("id"), "x&key=AAAA")
  assert.deepEqual(link.searchParams.getAll("key"), [new URL(unlock.code).searchParams.get("key")])
})

test("an answer opens only for the request it was sealed for and only to the card's recovery key", async () => {
  // A server that moves an answer to another of the user's requests gets nothing opened there.
  assert.equal(await openPhoneAnswer(code("0f5c3d2e-8a71-4b6c-9e10-2d4f6a8b0c1e"), unlock.sealed, recovery), null)
  // A seed that isn't the account's, as after a phone switch to other words, unlocks nothing.
  assert.equal(await openPhoneAnswer(code(), unlock.sealed, fromBase64(fixture.cards[0].header.kem)), null)
  assert.equal(await openPhoneAnswer(code(), "AAAA", recovery), null)
})

test("a new code sends a fresh public key and names it by its SHA-256, so the phone can check what the server hands it", async (t) => {
  const sent: string[] = []
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init!.body)).publicKey)
    return Response.json({ id: unlock.id }, { status: 201 })
  })
  const first = await newPhoneCode()
  const second = await newPhoneCode()

  assert.notEqual(sent[0], sent[1])
  assert.equal(fromBase64(sent[0]).length, 1216)
  assert.equal(first.text, codeText(unlock.id, fromBase64(sent[0])))
  assert.notEqual(first.text, second.text)
})

test("a refused request shows no code, so nobody scans one the server never stored", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }))
  await assert.rejects(newPhoneCode())
})
