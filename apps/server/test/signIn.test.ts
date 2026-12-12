import assert from "node:assert/strict"
import { test } from "node:test"
import { signIn } from "../web/src/utils/signIn.ts"

const password = "correct horse battery"

test("signing in sends the derived key and never the typed password", async (t) => {
  const bodies: string[] = []
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    bodies.push(String(init?.body))
    return new Response(null, { status: 204 })
  })

  const result = await signIn(
    "anna@example.com",
    password,
    async (email, typed) => `key of ${email} and ${typed.length}`
  )

  assert.deepEqual(result, { kind: "ok" })
  assert.deepEqual(JSON.parse(bodies[0]), { email: "anna@example.com", password: "key of anna@example.com and 21" })
  assert.ok(!bodies[0].includes(password))
})

test("a key that can't be derived sends nothing and says signing in didn't work", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }))

  const result = await signIn("anna@example.com", password, async () => {
    throw new Error("worker failed")
  })

  assert.deepEqual(result, { kind: "failed" })
  assert.equal(fetch.mock.callCount(), 0)
})
