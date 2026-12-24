import assert from "node:assert/strict"
import { hkdfSync, randomBytes } from "node:crypto"
import { test, type TestContext } from "node:test"
import { SignedOut } from "../web/src/api.ts"
import { fromBase64, toBase64 } from "../web/src/history/bytes.ts"
import { wrapSeed } from "../web/src/history/keys.ts"
import { unlock } from "../web/src/history/unlock.ts"
import { signIn } from "../web/src/utils/signIn.ts"

const email = "anna@example.com"
const password = "correct horse battery"
const seed = randomBytes(32)
const account = randomBytes(16)
const keyCheck = Buffer.from(hkdfSync("sha256", seed, Buffer.alloc(0), "colota/key-check/v2", 32))
const keys = { loginKey: toBase64(randomBytes(32)), unlockKey: toBase64(randomBytes(32)) }

/** Answers as the server does for Anna, whose phone wrapped `wrapped` with her password, or nothing yet. */
async function answering(t: TestContext, wrapped: Uint8Array | null, login = 204) {
  const wrappedKey = wrapped && toBase64(await wrapSeed(fromBase64(keys.unlockKey), wrapped, account))
  const requests: { url: string; body: string }[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    requests.push({ url, body: String(init?.body) })
    if (url === "/api/login") return new Response(null, { status: login })
    if (url === "/api/account") return Response.json({ account: toBase64(account), keyCheck: toBase64(keyCheck) })
    if (!wrappedKey) return new Response(null, { status: 404 })
    return Response.json({ account: toBase64(account), wrappedKey })
  })
  return requests
}

test("one password, derived once, signs in and opens the history", async (t) => {
  const requests = await answering(t, seed)
  const derive = t.mock.fn(async () => keys)

  const result = await signIn(email, password, derive)

  assert.equal(result.kind, "ok")
  assert.deepEqual(result.kind === "ok" && result.recoveryKey && Buffer.from(result.recoveryKey), seed)
  assert.equal(derive.mock.callCount(), 1)
  assert.deepEqual(JSON.parse(requests[0].body), { email, password: keys.loginKey })
  assert.ok(requests.every(({ body }) => !body.includes(password) && !body.includes(keys.unlockKey)))
})

test("a history that doesn't open leaves the user signed in without a key", async (t) => {
  await t.test("the phone wrapped nothing yet", async (t) => {
    await answering(t, null)
    assert.deepEqual(await signIn(email, password, async () => keys), { kind: "ok", recoveryKey: null })
  })
  await t.test("the wrapped seed isn't the account's", async (t) => {
    await answering(t, randomBytes(32))
    assert.deepEqual(await signIn(email, password, async () => keys), { kind: "ok", recoveryKey: null })
  })
})

test("a refused login never asks for the wrapped seed, which would count a second attempt", async (t) => {
  const requests = await answering(t, seed, 401)

  assert.deepEqual(await signIn(email, password, async () => keys), { kind: "wrong" })
  assert.deepEqual(
    requests.map(({ url }) => url),
    ["/api/login"]
  )
})

test("keys that can't be derived send nothing and say signing in didn't work", async (t) => {
  const requests = await answering(t, seed)

  const result = await signIn(email, password, async () => {
    throw new Error("worker failed")
  })

  assert.deepEqual(result, { kind: "failed" })
  assert.equal(requests.length, 0)
})

test("an ended session is told apart from a failed unlock, so a locked tab can show the sign-in", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }))
  await assert.rejects(
    unlock(email, password, async () => keys),
    SignedOut
  )

  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }))
  assert.deepEqual(await unlock(email, password, async () => keys), { kind: "failed" })
})

test("a session the browser didn't keep after signing in opens no history and doesn't break the sign-in", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) => {
    return new Response(null, { status: url === "/api/login" ? 204 : 401 })
  })
  assert.deepEqual(await signIn(email, password, async () => keys), { kind: "ok", recoveryKey: null })
})
