import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { logIn, logOut, readMe } from "../web/src/api.ts"

function answer(t: TestContext, response: Response | Error) {
  const calls: { url: string; init?: RequestInit }[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (response instanceof Error) throw response
    return response
  })
  return calls
}

const anna = { name: "Anna", email: "anna@example.com", role: "admin" }

test("without a session the page shows the login, and a server fault is not mistaken for one", async (t) => {
  answer(t, new Response(null, { status: 401 }))
  assert.equal(await readMe(), null)

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 500 }))
  await assert.rejects(readMe())

  t.mock.restoreAll()
  answer(t, Response.json(anna))
  assert.deepEqual(await readMe(), anna)
})

test("a login sends the email and password as JSON to /api/login", async (t) => {
  const calls = answer(t, new Response(null, { status: 204 }))

  assert.deepEqual(await logIn("anna@example.com", "correct horse battery"), { kind: "ok" })

  assert.equal(calls[0].url, "/api/login")
  assert.equal(calls[0].init?.method, "POST")
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    email: "anna@example.com",
    password: "correct horse battery"
  })
})

test("a refused login tells a wrong password from a limit, so the page can say how long to wait", async (t) => {
  answer(t, new Response(null, { status: 401 }))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "wrong" })

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 429, headers: { "retry-after": "840" } }))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "limited", retryAfterSeconds: 840 })

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 429 }))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "limited", retryAfterSeconds: 60 })

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 503 }))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "failed" })

  t.mock.restoreAll()
  answer(t, new TypeError("Failed to fetch"))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "failed" })
})

test("a logout of a session that had already ended still signs the page out, a failed one doesn't", async (t) => {
  answer(t, new Response(null, { status: 401 }))
  await logOut()

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 500 }))
  await assert.rejects(logOut())
})
