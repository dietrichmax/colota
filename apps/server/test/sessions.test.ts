import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test, type TestContext } from "node:test"
import { countSessionRead } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { anna, start } from "./phone.ts"

const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0"
const ben = { name: "Ben", email: "ben@example.com", password: loginKey("staple battery horse correct") }

async function browsers(t: TestContext) {
  const server = await start(t)
  const { app } = server
  const as = (session: string) => ({ "__Host-session": session })
  const sessionOf = (res: { cookies: { name: string; value: string }[] }) =>
    res.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  const logIn = async (userAgent = FIREFOX) =>
    sessionOf(
      await app.inject({ method: "POST", url: "/api/login", payload: anna, headers: { "user-agent": userAgent } })
    )
  const list = (session = server.session) => app.inject({ url: "/api/sessions", cookies: as(session) })
  const signOut = (id: string, session = server.session) =>
    app.inject({ method: "DELETE", url: `/api/sessions/${id}`, cookies: as(session) })
  const keep = (session: string) =>
    app.inject({
      method: "PUT",
      url: "/api/session/kept-key",
      cookies: as(session),
      payload: { keptKey: randomBytes(60).toString("base64") }
    })
  const keptKey = (session: string) => app.inject({ url: "/api/session/kept-key", cookies: as(session) })
  const me = (session: string) => app.inject({ url: "/api/me", cookies: as(session) })
  const idOf = async (label: string) => (await list()).json().find((s: { label: string }) => s.label === label).id
  const addBen = async () => {
    const { token } = (await app.inject({ method: "POST", url: "/api/invites", cookies: as(server.session) })).json()
    return sessionOf(await app.inject({ method: "POST", url: "/api/invites/accept", payload: { token, ...ben } }))
  }
  return { ...server, logIn, list, signOut, keep, keptKey, me, idOf, addBen }
}

test("a user sees each of their browsers, this one first, and until when each stays signed in", async (t) => {
  const { list, logIn, keep } = await browsers(t)
  const laptop = await logIn()
  await keep(laptop)

  const res = await list()

  assert.equal(res.statusCode, 200)
  const [here, other] = res.json()
  assert.equal(res.json().length, 2)
  assert.deepEqual(Object.keys(here).sort(), ["current", "id", "keptUntil", "label", "lastUsedAt"])
  assert.equal(here.current, true)
  assert.equal(here.keptUntil, null)
  assert.equal(other.current, false)
  assert.equal(other.label, "Firefox on Linux")
  const days = (Date.parse(other.keptUntil) - Date.now()) / 86_400_000
  assert.ok(days > 6.9 && days <= 7, "a kept browser says when it locks by itself")
})

test("a browser that stays signed in shows no later end than its session's, which signs it out", async (t) => {
  const { list, logIn, keep, superuser } = await browsers(t)
  await keep(await logIn())
  await superuser.query("update sessions set expires_at = now() + interval '3 days' where label is not null")

  const [, { keptUntil }] = (await list()).json()

  assert.ok(Math.abs((Date.parse(keptUntil) - Date.now()) / 86_400_000 - 3) < 0.01)
})

test("the list names no session by its token or its hash, so nothing in it signs anyone in", async (t) => {
  const { list, logIn, session, superuser, me } = await browsers(t)
  const laptop = await logIn()

  const body = (await list()).body

  const { rows } = await superuser.query<{ token_hash: Buffer }>("select token_hash from sessions")
  for (const token of [session, laptop]) assert.ok(!body.includes(token))
  for (const { token_hash } of rows) {
    assert.ok(!body.includes(token_hash.toString("hex")) && !body.includes(token_hash.toString("base64")))
  }
  for (const { id } of JSON.parse(body)) assert.equal((await me(id)).statusCode, 401)
})

test("an ended or expired session is not listed, so the list shows only browsers that can still open the history", async (t) => {
  const { list, logIn, superuser, app } = await browsers(t)
  const laptop = await logIn()
  await logIn("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/142.0 Safari/537.36")
  await app.inject({ method: "POST", url: "/api/logout", cookies: { "__Host-session": laptop } })
  await superuser.query(
    "update sessions set expires_at = now() - interval '1 second' where label = 'Chrome on Windows'"
  )

  assert.deepEqual(
    (await list()).json().map((s: { current: boolean }) => s.current),
    [true]
  )
})

test("signing a browser out ends its session at once and its kept key with it", async (t) => {
  const { logIn, keep, signOut, idOf, me, list, session, superuser } = await browsers(t)
  const laptop = await logIn()
  await keep(laptop)

  assert.equal((await signOut(await idOf("Firefox on Linux"))).statusCode, 204)

  assert.equal((await me(laptop)).statusCode, 401)
  assert.equal((await me(session)).statusCode, 200)
  assert.equal((await list()).json().length, 1)
  const kept = await superuser.query("select 1 from sessions where kept_key is not null")
  assert.equal(kept.rowCount, 0)
})

test("another user's browsers are not listed and can't be signed out, even in the same household", async (t) => {
  const { addBen, list, signOut, keep, keptKey, me, session } = await browsers(t)
  const bens = await addBen()
  await keep(session)
  const [annas] = (await list()).json()

  const bensList = await list(bens)
  assert.deepEqual(
    bensList.json().map((s: { current: boolean }) => s.current),
    [true]
  )
  assert.ok(!bensList.body.includes(annas.id))
  assert.equal((await signOut(annas.id, bens)).statusCode, 404)

  assert.equal((await me(session)).statusCode, 200)
  assert.equal((await keptKey(session)).statusCode, 200)
})

test("an unknown or expired session answers 404, so a browser that ended meanwhile shows as gone", async (t) => {
  const { signOut, logIn, idOf, superuser } = await browsers(t)
  await logIn()
  const id = await idOf("Firefox on Linux")
  await superuser.query("update sessions set expires_at = now() - interval '1 second' where id = $1", [id])

  assert.equal((await signOut("0193a3f1-0000-7000-8000-000000000000")).statusCode, 404)
  assert.equal((await signOut(id)).statusCode, 404)
})

test("listing and signing out count as session reads, so a stolen session can't call them without end", async (t) => {
  const { list, signOut, logIn, idOf, me, pool, superuser } = await browsers(t)
  const laptop = await logIn()
  const id = await idOf("Firefox on Linux")
  const { rows } = await superuser.query("select id from users")
  await assert.rejects(async () => {
    for (;;) await countSessionRead(pool, rows[0].id)
  })

  assert.equal((await list()).statusCode, 429)
  assert.equal((await signOut(id)).statusCode, 429)
  assert.equal((await me(laptop)).statusCode, 200, "a refused sign-out ends nothing")
})

test("only a short label of the browser is stored, never the User-Agent it came from", async (t) => {
  const { logIn, superuser } = await browsers(t)
  const userAgent = `${FIREFOX} unique-marker-${randomBytes(8).toString("hex")}`
  await logIn(userAgent)

  const { rows } = await superuser.query("select * from sessions where label is not null")
  assert.equal(rows.length, 1)
  assert.equal(rows[0].label, "Firefox on Linux")
  const stored = JSON.stringify(rows[0])
  assert.ok(!stored.includes("unique-marker") && !stored.includes("Gecko"))
})

test("a browser's last use moves at most once a day, also in the last weeks before its session must end", async (t) => {
  const { list, logIn, me, superuser } = await browsers(t)
  const laptop = await logIn()
  const daysSinceUse = async () => {
    const [, { lastUsedAt }] = (await list()).json()
    return (Date.now() - Date.parse(lastUsedAt)) / 86_400_000
  }
  const lastUsed = (hours: number) =>
    superuser.query(
      `update sessions set created_at = now() - interval '80 days', expires_at = now() + interval '10 days',
         last_used_at = now() - make_interval(hours => $1) where label is not null`,
      [hours]
    )

  await lastUsed(48)
  assert.ok(Math.abs((await daysSinceUse()) - 2) < 0.01)
  await me(laptop)
  assert.ok((await daysSinceUse()) < 0.01)

  await lastUsed(12)
  await me(laptop)
  assert.ok(Math.abs((await daysSinceUse()) - 0.5) < 0.01)
})
