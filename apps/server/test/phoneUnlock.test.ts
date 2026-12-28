import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64 } from "../web/src/history/bytes.ts"
import type { UnlockAnswer } from "../web/src/api/account.ts"
import { codeText, newPhoneCode, openPhoneAnswer, waitForAnswer } from "../web/src/history/phoneUnlock.ts"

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

test("a new code draws a fresh key that only the link carries, so the server never sees it", async (t) => {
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

test("a code opened in Colota waits behind the app and takes the answer when the browser is back", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] })
  let hidden = true
  let reads = 0
  const ends: unknown[] = []
  const read = async (): Promise<UnlockAnswer> => {
    reads++
    return { kind: "sealed", sealed: "answer" }
  }
  const { poll } = waitForAnswer(
    read,
    () => hidden,
    (sealed) => ends.push(sealed)
  )
  t.mock.timers.tick(30_000)
  // The server hands the answer out once, so one read behind the app could lose it with the connection.
  assert.equal(reads, 0)

  hidden = false
  await poll()
  t.mock.timers.tick(200_000)
  assert.deepEqual([reads, ends], [1, ["answer"]])
})

test("one read is on its way at a time, or the second would call an answered code gone", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] })
  const answers: ((answer: UnlockAnswer) => void)[] = []
  const ends: unknown[] = []
  const { poll } = waitForAnswer(
    () => new Promise((resolve) => answers.push(resolve)),
    () => false,
    (sealed) => ends.push(sealed)
  )
  t.mock.timers.tick(2000)
  t.mock.timers.tick(2000)
  poll()
  assert.equal(answers.length, 1)

  answers[0]!({ kind: "waiting" })
  await new Promise(setImmediate)
  t.mock.timers.tick(2000)
  assert.equal(answers.length, 2)
  answers[1]!({ kind: "gone" })
  await new Promise(setImmediate)
  assert.deepEqual(ends, [null])
})

test("the wait ends with the code after 2 minutes, and a page left before hears nothing", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] })
  const ends: unknown[] = []
  const wait = () =>
    waitForAnswer(
      async () => ({ kind: "waiting" }),
      () => false,
      (sealed) => ends.push(sealed)
    )
  wait()
  wait().stop()
  t.mock.timers.tick(119_999)
  assert.deepEqual(ends, [])
  t.mock.timers.tick(1)
  assert.deepEqual(ends, [null])
})
