import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test, type TestContext } from "node:test"
import { keepUnlocked, reopen } from "../web/src/history/keepUnlocked.ts"

type Request = { result?: unknown; onsuccess?: () => void }

/** IndexedDB as far as the kept key uses it: a request works at once, its write counts once the transaction commits. */
function browserStore(t: TestContext) {
  const kept = new Map<string, unknown>()
  const state = { commits: true }
  const transaction = () => {
    const ending: { error: Error; oncomplete?: () => void; onabort?: () => void; objectStore?: unknown } = {
      error: new Error("QuotaExceededError")
    }
    const run = (write: () => void, result?: unknown): Request => {
      const request: Request = { result }
      setImmediate(() => {
        request.onsuccess?.()
        setImmediate(() => {
          if (!state.commits) return ending.onabort?.()
          write()
          ending.oncomplete?.()
        })
      })
      return request
    }
    ending.objectStore = () => ({
      get: (id: string) => run(() => {}, kept.get(id)),
      put: (value: unknown, id: string) => run(() => kept.set(id, value)),
      delete: (id: string) => run(() => kept.delete(id))
    })
    return ending
  }
  const store = {
    open: () => {
      const opening: Request = { result: { transaction, close: () => {} } }
      setImmediate(() => opening.onsuccess?.())
      return opening
    }
  }
  Object.assign(globalThis, { indexedDB: store })
  t.after(() => Reflect.deleteProperty(globalThis, "indexedDB"))
  return { kept, state }
}

/** The session's kept key as the server holds it. */
function server(t: TestContext) {
  const session = { keptKey: null as string | null, puts: 0, down: false }
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(url, "/api/session/kept-key")
    if (session.down) return new Response(null, { status: 500 })
    if (init?.method === "PUT") {
      session.puts++
      session.keptKey = JSON.parse(init.body as string).keptKey
    }
    if (init?.method === "DELETE") session.keptKey = null
    if (init?.method) return new Response(null, { status: 204 })
    return session.keptKey ? Response.json({ keptKey: session.keptKey }) : new Response(null, { status: 404 })
  })
  return session
}

const EMAIL = "Anna@example.com"

test("a key the browser couldn't store isn't sent to the server, so no half is kept that nothing opens", async (t) => {
  const browser = browserStore(t)
  const session = server(t)
  browser.state.commits = false

  assert.equal(await keepUnlocked(EMAIL, new Uint8Array(randomBytes(32))), false)

  assert.equal(session.puts, 0)
})

test("once the server's half is gone the browser deletes its own, so no key stays here past the 7 days", async (t) => {
  const browser = browserStore(t)
  const session = server(t)
  const recoveryKey = new Uint8Array(randomBytes(32))
  assert.equal(await keepUnlocked(EMAIL, recoveryKey), true)
  assert.deepEqual(await reopen(EMAIL), recoveryKey)

  // A read that fails says nothing about the server's half.
  session.down = true
  assert.equal(await reopen(EMAIL), null)
  assert.equal(browser.kept.has("anna@example.com"), true)

  session.down = false
  session.keptKey = null
  assert.equal(await reopen(EMAIL), null)
  assert.equal(browser.kept.size, 0)
})
