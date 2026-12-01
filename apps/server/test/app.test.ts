import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { format } from "node:util"
import { buildApp } from "../src/app.ts"
import { inHousehold, inScope, migrate } from "../src/database.ts"
import { createDatabase } from "./database.ts"

const anna = { name: "Anna", email: "anna@example.com", password: "correct horse battery" }

async function start(t: TestContext) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool)
  t.after(() => app.close())

  const post = (url: string, payload?: object, headers = {}) => app.inject({ method: "POST", url, payload, headers })
  const me = (session?: string) =>
    app.inject({ url: "/api/me", cookies: session ? { "__Host-session": session } : undefined })
  return { ...db, app, post, me }
}

const sessionOf = (res: { cookies: { name: string; value: string }[] }) =>
  res.cookies.find((cookie) => cookie.name === "__Host-session")?.value

test("GET /health tells a container check that the server is up without a login", async (t) => {
  const { app } = await start(t)

  const res = await app.inject("/health")

  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json(), { status: "ok" })
})

test("only the first visitor becomes admin, even if several try at once", async (t) => {
  const { post, me, pool } = await start(t)
  const visitors = ["anna", "ben", "carl"].map((name) => ({ ...anna, name, email: `${name}@example.com` }))

  const results = await Promise.all(visitors.map((visitor) => post("/api/setup", visitor)))
  const late = await post("/api/setup", { ...anna, email: "late@example.com" })

  assert.deepEqual(results.map((res) => res.statusCode).sort(), [204, 409, 409])
  assert.equal(late.statusCode, 409)
  const first = visitors[results.findIndex((res) => res.statusCode === 204)]
  const session = sessionOf(results.find((res) => res.statusCode === 204)!)
  assert.deepEqual((await me(session)).json(), { name: first.name, email: first.email, role: "admin" })
  for (const { email } of visitors.filter((visitor) => visitor !== first)) {
    const { rowCount } = await inScope(pool, "login_email", email, (client) => client.query("select 1 from users"))
    assert.equal(rowCount, 0)
  }
})

test("a failed setup can be tried again", async (t) => {
  const { post, pool } = await start(t)
  await pool.query("alter table users add constraint broken check (name <> 'Anna')")
  t.mock.method(console, "error", () => {})

  const failed = await post("/api/setup", anna)
  await pool.query("alter table users drop constraint broken")
  const second = await post("/api/setup", anna)

  assert.equal(failed.statusCode, 500)
  assert.equal(second.statusCode, 204)
})

test("login ignores upper case in the email and accepts both forms of an umlaut in the password", async (t) => {
  const { post, me } = await start(t)
  await post("/api/setup", { ...anna, email: "ANNA@example.com", password: "schöne grüße".normalize("NFC") })

  const res = await post("/api/login", { email: "Anna@Example.com", password: "schöne grüße".normalize("NFD") })

  assert.equal(res.statusCode, 204)
  assert.equal((await me(sessionOf(res))).json().email, anna.email)
})

test("a wrong password and an unknown email look the same, also in the time they take", async (t) => {
  const { post } = await start(t)
  await post("/api/setup", anna)
  const attempt = async (email: string) => {
    const times: number[] = []
    let res
    for (let i = 0; i < 5; i++) {
      // CPU time, because elapsed time varies on a busy computer.
      const started = process.cpuUsage()
      res = await post("/api/login", { email, password: "wrong password" })
      const { user, system } = process.cpuUsage(started)
      times.push((user + system) / 1000)
    }
    return { status: res!.statusCode, body: res!.body, session: sessionOf(res!), fastest: Math.min(...times) }
  }

  const { fastest: wrongTime, ...wrong } = await attempt(anna.email)
  const { fastest: unknownTime, ...unknown } = await attempt("nobody@example.com")

  assert.equal(wrong.status, 401)
  assert.equal(wrong.session, undefined)
  assert.deepEqual(unknown, wrong)
  assert.ok(unknownTime > wrongTime / 2, `${unknownTime} ms of CPU time against ${wrongTime} ms`)
})

test("scripts and plain HTTP can't read the session cookie, and the database only holds hashes", async (t) => {
  const { post, superuser } = await start(t)

  const res = await post("/api/setup", anna)

  const session = sessionOf(res)!
  assert.equal(
    res.headers["set-cookie"],
    `__Host-session=${session}; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax`
  )
  assert.ok(session.length >= 43)
  const { rows } = await superuser.query(
    "select password_hash, encode(token_hash, 'hex') as token_hash from users, sessions"
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].token_hash, createHash("sha256").update(session).digest("hex"))
  assert.match(rows[0].password_hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[\w+/]{22}\$[\w+/]{43}$/)
})

test("logging out ends this session for good and leaves the others", async (t) => {
  const { app, post, me } = await start(t)
  const phone = sessionOf(await post("/api/setup", anna))!
  const laptop = sessionOf(await post("/api/login", anna))!

  const res = await app.inject({ method: "POST", url: "/api/logout", cookies: { "__Host-session": laptop } })

  assert.equal(res.statusCode, 204)
  assert.equal(res.headers["set-cookie"], "__Host-session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax")
  assert.equal((await me(laptop)).statusCode, 401)
  assert.equal((await me(phone)).statusCode, 200)
})

test("a session in use is extended once a day, and one that has expired no longer works", async (t) => {
  const { post, me, superuser } = await start(t)
  const session = sessionOf(await post("/api/setup", anna))!
  const expireIn = (time: string) => superuser.query("update sessions set expires_at = now() + $1::interval", [time])

  const fresh = await me(session)
  await expireIn("28 days")
  const older = await me(session)
  const { rows } = await superuser.query("select expires_at > now() + interval '29 days' as extended from sessions")
  await expireIn("-1 second")
  const expired = await me(session)
  await post("/api/login", anna)
  const left = await superuser.query("select 1 from sessions")

  assert.equal(sessionOf(fresh), undefined)
  assert.equal(sessionOf(older), session)
  assert.equal(rows[0].extended, true)
  assert.equal(expired.statusCode, 401)
  // Only the new session, because the login deleted the expired one.
  assert.equal(left.rowCount, 1)
})

test("a session stops working when its user is deleted", async (t) => {
  const { post, me, superuser } = await start(t)
  const session = sessionOf(await post("/api/setup", anna))!
  // Like a user deleted between the two reads of a session check.
  await superuser.query("alter table sessions drop constraint sessions_household_id_user_id_fkey")

  await superuser.query("delete from users")

  assert.equal((await me(session)).statusCode, 401)
})

test("deleting a user also deletes their sessions", async (t) => {
  const { post, superuser } = await start(t)
  await post("/api/setup", anna)

  await superuser.query("delete from users")

  assert.equal((await superuser.query("select 1 from sessions")).rowCount, 0)
})

test("the session is found among other cookies, and similar names don't count", async (t) => {
  const { app, post } = await start(t)
  const session = sessionOf(await post("/api/setup", anna))!
  const me = async (cookie: string) => (await app.inject({ url: "/api/me", headers: { cookie } })).statusCode

  assert.equal(await me(`theme=dark; x__Host-session=wrong; __Host-session2=wrong;__Host-session=${session}; a=b`), 200)
  assert.equal(await me(`x__Host-session=${session}; __Host-session2=${session}`), 401)
  assert.equal(await me("__Host-session="), 401)
})

test("another app on the domain can't replace the session with a name that only looks the same", async (t) => {
  const { app, post } = await start(t)
  const session = sessionOf(await post("/api/setup", anna))!
  const me = async (cookie: string) => (await app.inject({ url: "/api/me", headers: { cookie } })).statusCode

  // Node reads the byte 0xA0 as a non-breaking space. Browsers let other apps set such a name.
  for (const prefix of ["\xa0", "\x85", "\t", "\ufeff"]) {
    assert.equal(await me(`${prefix}__Host-session=${session}`), 401)
    assert.equal(await me(`${prefix}__Host-session=other; __Host-session=${session}`), 200)
  }
})

test("every route needs a login unless it is marked as public", async (t) => {
  const { app, post, me } = await start(t)
  await post("/api/setup", anna)

  assert.equal((await me()).statusCode, 401)
  assert.equal((await me("made-up")).statusCode, 401)
  assert.equal((await post("/api/logout")).statusCode, 401)
  assert.equal((await app.inject("/api/unknown")).statusCode, 401)
})

test("other sites can't send changes with the user's cookie", async (t) => {
  const { app, post } = await start(t)
  const session = sessionOf(await post("/api/setup", anna))!
  const logout = async (headers: Record<string, string>) => {
    const res = await app.inject({
      method: "POST",
      url: "/api/logout",
      cookies: { "__Host-session": session },
      headers: { host: "colota.example.com", ...headers }
    })
    return res.statusCode
  }

  assert.equal(await logout({ "sec-fetch-site": "cross-site" }), 403)
  // Another app on the same domain.
  assert.equal(await logout({ "sec-fetch-site": "same-site", origin: "https://other.example.com" }), 403)
  assert.equal(await logout({ origin: "https://other.example.com" }), 403)
  assert.equal(await logout({ origin: "null" }), 403)
  assert.equal(await logout({ origin: "https://colota.example.com" }), 204)
})

test("the user's own browser can send changes, and links from other sites still open", async (t) => {
  const { app, post } = await start(t)
  const cookies = { "__Host-session": sessionOf(await post("/api/setup", anna))! }

  const link = await app.inject({ url: "/api/me", cookies, headers: { "sec-fetch-site": "cross-site" } })
  const logout = await app.inject({
    method: "POST",
    url: "/api/logout",
    cookies,
    headers: { "sec-fetch-site": "same-origin" }
  })

  assert.equal(link.statusCode, 200)
  assert.equal(logout.statusCode, 204)
})

test("a login or session check only opens its own row, and can't change it", async (t) => {
  const { post, pool } = await start(t)
  await post("/api/setup", anna)
  const household = randomUUID()
  const ben = randomUUID()
  const hash = "ab".repeat(32)
  await inHousehold(pool, household, async (client) => {
    await client.query("insert into households (id, name) values ($1, 'Ben')", [household])
    await client.query("insert into users values ($1, $2, 'Ben', 'ben@example.com', 'x', 'admin')", [ben, household])
    await client.query("insert into sessions values (decode($1, 'hex'), $2, $3, now() + interval '1 day')", [
      hash,
      household,
      ben
    ])
  })

  const login = await inScope(pool, "login_email", "ben@example.com", async (client) => ({
    users: (await client.query("select email from users")).rows,
    sessions: (await client.query("select 1 from sessions")).rowCount,
    changed: (await client.query("update users set name = 'changed'")).rowCount
  }))
  const session = await inScope(pool, "session_hash", hash, async (client) => ({
    users: (await client.query("select 1 from users")).rowCount,
    sessions: (await client.query("select user_id from sessions")).rows,
    deleted: (await client.query("delete from sessions")).rowCount
  }))
  const outside = [await pool.query("select 1 from users"), await pool.query("select 1 from sessions")]

  assert.deepEqual(login, { users: [{ email: "ben@example.com" }], sessions: 0, changed: 0 })
  assert.deepEqual(session, { users: 0, sessions: [{ user_id: ben }], deleted: 0 })
  assert.deepEqual(
    outside.map((result) => result.rowCount),
    [0, 0]
  )
})

test("an email belongs to one account, and a session to its user's household", async (t) => {
  const { post, superuser } = await start(t)
  await post("/api/setup", anna)
  const household = randomUUID()
  await superuser.query("insert into households (id, name) values ($1, 'Ben')", [household])
  const addUser = (email: string) =>
    superuser.query("insert into users values ($1, $2, 'Ben', $3, 'x', 'user')", [randomUUID(), household, email])

  await assert.rejects(addUser(anna.email), /users_email_key/)
  await assert.rejects(addUser("Anna@example.com"), /users_email_check/)
  await assert.rejects(
    superuser.query("insert into sessions select '\\x00', $1, id, now() from users", [household]),
    /foreign key/
  )
})

test("setup accepts 12 to 256 characters as a password and any name without control characters", async (t) => {
  const { post } = await start(t)
  const status = async (changes: object) => (await post("/api/setup", { ...anna, ...changes })).statusCode

  assert.equal(await status({ password: "x".repeat(11) }), 400)
  assert.equal(await status({ password: "x".repeat(257) }), 400)
  assert.equal(await status({ name: "Anna\u0000" }), 400)
  assert.equal(await status({ name: "Änna 👋 O'Neil", password: "x".repeat(256) }), 204)
  // Valid, so the server only refuses it because it is already set up.
  assert.equal(await status({ password: "x".repeat(12) }), 409)
})

test("errors are problem details, and neither the answer nor the log holds what the user entered", async (t) => {
  const { post, pool } = await start(t)
  const log = t.mock.method(console, "error", () => {})

  const short = await post("/api/setup", { ...anna, password: "too short" })
  // PostgreSQL puts row values in `detail`.
  t.mock.method(pool, "connect", async () => {
    throw Object.assign(new Error("broken"), { detail: `Key (email)=(${anna.email}) already exists.` })
  })
  const failed = await post("/api/login", anna)

  assert.equal(short.statusCode, 400)
  assert.match(String(short.headers["content-type"]), /^application\/problem\+json/)
  assert.equal(short.headers["cache-control"], "no-store")
  assert.ok(!short.body.includes("too short"))
  assert.deepEqual(failed.json(), { title: "Internal Server Error", status: 500 })
  assert.equal(log.mock.callCount(), 1)
  // As console.error would print it.
  const logged = format(...log.mock.calls[0].arguments)
  assert.match(logged, /broken/)
  assert.ok(!logged.includes(anna.email))
})
