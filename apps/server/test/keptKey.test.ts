import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test, type TestContext } from "node:test"
import { deleteExpiredSeeds } from "../src/accounts/expiredSeeds.ts"
import { inScope } from "../src/db/database.ts"
import { countSessionRead } from "../src/http/limits.ts"
import { anna, start } from "./phone.ts"

const KEPT = randomBytes(60).toString("base64")

async function keeping(t: TestContext) {
  const server = await start(t)
  const call = (method: "GET" | "PUT" | "DELETE", session: string | null = server.session, payload?: object) =>
    server.app.inject({
      method,
      url: "/api/session/kept-key",
      cookies: session ? { "__Host-session": session } : undefined,
      payload
    })
  const keep = (session?: string | null, keptKey = KEPT) => call("PUT", session, { keptKey })
  const read = (session?: string | null) => call("GET", session)
  const logIn = async () => {
    const res = await server.app.inject({ method: "POST", url: "/api/login", payload: anna })
    return res.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  }
  return { ...server, call, keep, read, logIn }
}

test("a browser that keeps its history unlocked gets its sealed key back with its session", async (t) => {
  const { keep, read } = await keeping(t)
  assert.equal((await read()).statusCode, 404)

  assert.equal((await keep()).statusCode, 204)

  const kept = await read()
  assert.equal(kept.statusCode, 200)
  assert.deepEqual(kept.json(), { keptKey: KEPT })
})

test("Lock and sign-out end keeping unlocked, so the browser needs the password again", async (t) => {
  const { app, call, keep, read, session, superuser } = await keeping(t)
  const keptKeys = async () => (await superuser.query("select 1 from sessions where kept_key is not null")).rowCount
  await keep()
  assert.equal((await call("DELETE")).statusCode, 204)
  assert.equal((await read()).statusCode, 404)
  assert.equal(await keptKeys(), 0)

  await keep()
  await app.inject({ method: "POST", url: "/api/logout", cookies: { "__Host-session": session } })
  assert.equal(await keptKeys(), 0)
})

test("the key stays with the session that kept it, so another browser of the same person doesn't get it", async (t) => {
  const { keep, read, logIn } = await keeping(t)
  const laptop = await logIn()
  await keep()

  assert.equal((await read(laptop)).statusCode, 404)
  assert.equal((await read(null)).statusCode, 401)
  assert.equal((await keep(null)).statusCode, 401)
})

test("a browser stays unlocked for 7 days, not for the session's 30", async (t) => {
  const { keep, read, superuser, pool } = await keeping(t)
  await keep()
  await deleteExpiredSeeds(pool)
  assert.equal((await read()).statusCode, 200, "the cleanup leaves a key whose 7 days still run")
  const { rows } = await superuser.query(
    "select kept_until - now() between interval '6 days 23 hours' and interval '7 days' as week from sessions"
  )
  assert.equal(rows[0].week, true)

  await superuser.query("update sessions set kept_until = now() - interval '1 second'")

  assert.equal((await read()).statusCode, 404)
  await deleteExpiredSeeds(pool)
  const kept = await superuser.query("select 1 from sessions where kept_key is not null")
  assert.equal(kept.rowCount, 0, "the cleanup deletes the ended key, so its bytes stay in no database copy or backup")
  assert.equal((await read()).statusCode, 404, "the session itself stays signed in")
})

test("the cleanup's scope reads no session and can only empty an ended key, never write one", async (t) => {
  const { keep, superuser, pool } = await keeping(t)
  await keep()
  await superuser.query("update sessions set kept_until = now() - interval '1 second'")

  const read = await inScope(pool, "expired_sweep", "on", (client) => client.query("select 1 from sessions"))
  assert.equal(read.rowCount, 0)
  await assert.rejects(
    inScope(pool, "expired_sweep", "on", (client) => client.query("update sessions set kept_key = '\\x00'")),
    /row-level security/
  )
})

test("only a sealed key of 60 bytes is kept, so the browser never gets one it can't open", async (t) => {
  const { keep, read } = await keeping(t)

  for (const size of [59, 61])
    assert.equal((await keep(undefined, randomBytes(size).toString("base64"))).statusCode, 400)

  assert.equal((await read()).statusCode, 404)
})

test("keeping and reading the key count as session reads, so a stolen session can't call them without end", async (t) => {
  const { keep, read, pool, superuser } = await keeping(t)
  await keep()
  const { rows } = await superuser.query("select id from users")
  await assert.rejects(async () => {
    for (;;) await countSessionRead(pool, rows[0].id)
  })

  assert.equal((await keep()).statusCode, 429)
  assert.equal((await read()).statusCode, 429)
})
