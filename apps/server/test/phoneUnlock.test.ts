import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64 } from "../web/src/history/bytes.ts"
import { codeText, newPhoneCode, openPhoneAnswer } from "../web/src/history/phoneUnlock.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const { unlock } = fixture
const keyCheck = fromBase64(fixture.seed.keyCheck)
const code = (id = unlock.id) => ({ id, text: "", key: fromBase64(unlock.key) })

test("the browser opens the phone's answer in fixtures/server and gets the account's seed", async () => {
  assert.equal(codeText(unlock.id, fromBase64(unlock.key)), unlock.code)

  assert.deepEqual(await openPhoneAnswer(code(), unlock.sealed, keyCheck), fromBase64(fixture.seed.seed))
})

test("an id from the server can't add a key to the link, so the phone seals with the browser's own key", () => {
  const link = new URL(codeText("x&key=AAAA", fromBase64(unlock.key)))

  assert.equal(link.searchParams.get("id"), "x&key=AAAA")
  assert.deepEqual(link.searchParams.getAll("key"), [new URL(unlock.code).searchParams.get("key")])
})

test("an answer opens only for the request it was sealed for and only to the account's seed", async () => {
  // A server that moves an answer to another of the user's requests gets nothing opened there.
  assert.equal(await openPhoneAnswer(code("0f5c3d2e-8a71-4b6c-9e10-2d4f6a8b0c1e"), unlock.sealed, keyCheck), null)
  // A seed that isn't the account's, as after new recovery words, unlocks nothing.
  assert.equal(await openPhoneAnswer(code(), unlock.sealed, new Uint8Array(32)), null)
  assert.equal(await openPhoneAnswer(code(), "AAAA", keyCheck), null)
})

test("a new code draws a fresh key that only the QR code carries, so the server never sees it", async (t) => {
  const sent: unknown[] = []
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    sent.push(JSON.parse(String(init!.body)))
    return Response.json({ id: unlock.id }, { status: 201 })
  })
  const first = await newPhoneCode()
  const second = await newPhoneCode()

  assert.deepEqual(sent, [{}, {}])
  assert.equal(first.key.length, 32)
  assert.notDeepEqual(first.key, second.key)
  assert.equal(first.text, codeText(unlock.id, first.key))
})

test("a refused request shows no code, so nobody scans one the server never stored", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }))
  await assert.rejects(newPhoneCode())
})
