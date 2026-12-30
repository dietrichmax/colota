import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { format } from "node:util"
import type { Pool } from "pg"
import { buildApp } from "../src/app.ts"
import { inHousehold, inScope, migrate } from "../src/db/database.ts"
import { VERSION } from "../src/version.ts"
import { createDatabase } from "./database.ts"
import { loginKey } from "./loginKey.ts"

const anna = { name: "Anna", email: "anna@example.com", password: loginKey("correct horse battery") }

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

type Response = { cookies: { name: string; value: string }[] }
const cookieOf = (res: Response, name: string) => res.cookies.find((cookie) => cookie.name === name)?.value
const sessionOf = (res: Response) => cookieOf(res, "__Host-session")
const browserOf = (res: Response) => res.cookies.find((cookie) => cookie.name.startsWith("__Host-browser-"))?.value
const browserCookie = (email: string, token: string) =>
  `__Host-browser-${createHash("sha256").update(email).digest("hex").slice(0, 16)}=${token}`

/** Ben is in Anna's household, so row-level security doesn't keep them apart. */
async function addBen(superuser: Pool) {
  const ben = randomUUID()
  const benBrowser = "bens-browser".padEnd(43, "-")
  const { rows } = await superuser.query(
    `insert into users select $1, household_id, 'Ben', 'ben@example.com', password_hash, 'user'
     from users returning household_id`,
    [ben]
  )
  const household = rows[0].household_id
  await superuser.query("insert into browsers values (sha256($1::bytea), $2, $3, now() + interval '90 days')", [
    benBrowser,
    household,
    ben
  ])
  return { ben, benBrowser, household }
}

test("GET /health tells a container check that the server is up without a login", async (t) => {
  const { app } = await start(t)

  const res = await app.inject("/health")

  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.json(), { status: "ok" })
})

test("without a setup token the setup status says anyone who opens the server may set it up", async (t) => {
  const { app } = await start(t)

  assert.deepEqual((await app.inject("/api/setup")).json(), {
    needed: true,
    needsToken: false,
    version: VERSION,
    restore: null
  })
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
  assert.deepEqual((await me(session)).json(), {
    name: first.name,
    email: first.email,
    role: "admin",
    version: VERSION,
    sendsMail: false
  })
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

test("login ignores upper case in the email", async (t) => {
  const { post, me } = await start(t)
  await post("/api/setup", { ...anna, email: "ANNA@example.com" })

  const res = await post("/api/login", { ...anna, email: "Anna@Example.com" })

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
      res = await post("/api/login", { email, password: loginKey("wrong password") })
      const { user, system } = process.cpuUsage(started)
      times.push((user + system) / 1000)
    }
    return { status: res!.statusCode, body: res!.body, cookies: res!.cookies, fastest: Math.min(...times) }
  }

  const { fastest: wrongTime, ...wrong } = await attempt(anna.email)
  const { fastest: unknownTime, ...unknown } = await attempt("nobody@example.com")

  assert.equal(wrong.status, 401)
  assert.deepEqual(wrong.cookies, [])
  assert.deepEqual(unknown, wrong)
  assert.ok(unknownTime > wrongTime / 2, `${unknownTime} ms of CPU time against ${wrongTime} ms`)
})

test("scripts and plain HTTP can't read the cookies, and the database only holds hashes", async (t) => {
  const { post, superuser } = await start(t)

  const res = await post("/api/setup", anna)

  const session = sessionOf(res)!
  const browser = browserOf(res)!
  assert.deepEqual(res.headers["set-cookie"], [
    `__Host-session=${session}; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax`,
    `${browserCookie(anna.email, browser)}; Max-Age=15552000; Path=/; HttpOnly; Secure; SameSite=Lax`
  ])
  assert.ok(session.length >= 43 && browser.length >= 43)
  assert.notEqual(session, browser)
  const { rows } = await superuser.query(
    `select password_hash, encode(sessions.token_hash, 'hex') as session, encode(browsers.token_hash, 'hex') as browser
     from users, sessions, browsers`
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].session, createHash("sha256").update(session).digest("hex"))
  assert.equal(rows[0].browser, createHash("sha256").update(browser).digest("hex"))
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
  await superuser.query(
    "update sessions set last_used_at = now() - interval '2 days', expires_at = now() + interval '28 days'"
  )
  const older = await me(session)
  const { rows } = await superuser.query("select expires_at > now() + interval '29 days' as extended from sessions")
  await expireIn("-1 second")
  const expired = await me(session)
  await post("/api/login", anna)
  const left = await superuser.query("select 1 from sessions")

  assert.equal(sessionOf(fresh), undefined)
  assert.equal(
    older.headers["set-cookie"],
    `__Host-session=${session}; Max-Age=2592000; Path=/; HttpOnly; Secure; SameSite=Lax`
  )
  assert.equal(rows[0].extended, true)
  assert.equal(expired.statusCode, 401)
  // Only the new session, because the login deleted the expired one.
  assert.equal(left.rowCount, 1)
})

test("a session ends 90 days after its login however much it is used, so a stolen cookie doesn't work forever", async (t) => {
  const { post, me, superuser } = await start(t)
  const session = sessionOf(await post("/api/setup", anna))!
  const useAt = async (daysAfterLogin: number) => {
    await superuser.query(
      `update sessions set created_at = now() - make_interval(days => $1), last_used_at = now() - interval '2 days',
         expires_at = now() + interval '1 day'`,
      [daysAfterLogin]
    )
    assert.equal((await me(session)).statusCode, 200)
    const { rows } = await superuser.query(
      "select round(extract(epoch from expires_at - created_at) / 86400)::int as days from sessions"
    )
    return rows[0].days
  }

  assert.equal(await useAt(59), 89)
  assert.equal(await useAt(89), 90)
})

test("a session stops working when its user is deleted", async (t) => {
  const { post, me, superuser } = await start(t)
  const session = sessionOf(await post("/api/setup", anna))!
  // Like a user deleted between the two reads of a session check.
  await superuser.query("alter table sessions drop constraint sessions_household_id_user_id_fkey")

  await superuser.query("delete from users")

  assert.equal((await me(session)).statusCode, 401)
})

test("deleting a user also deletes their sessions and remembered browsers", async (t) => {
  const { post, superuser } = await start(t)
  await post("/api/setup", anna)

  await superuser.query("delete from users")

  assert.equal((await superuser.query("select 1 from sessions")).rowCount, 0)
  assert.equal((await superuser.query("select 1 from browsers")).rowCount, 0)
})

test("a browser is remembered for 180 days after its last login, also after logging out", async (t) => {
  const { app, post, superuser } = await start(t)
  const first = await post("/api/setup", anna)
  const browser = browserOf(first)!
  const login = async () => browserOf(await post("/api/login", anna, { cookie: browserCookie(anna.email, browser) }))
  const days = async () =>
    (
      await superuser.query(
        "select round(extract(epoch from expires_at - now()) / 86400)::int as days from browsers order by 1"
      )
    ).rows
  await addBen(superuser)

  await superuser.query("update browsers set expires_at = now() + interval '1 day'")
  const headers = { cookie: `__Host-session=${sessionOf(first)}; ${browserCookie(anna.email, browser)}` }
  assert.equal((await app.inject({ method: "POST", url: "/api/logout", headers })).statusCode, 204)
  assert.equal(await login(), browser)
  // Only this browser, not Ben's.
  assert.deepEqual(await days(), [{ days: 1 }, { days: 180 }])

  await superuser.query("update browsers set expires_at = now()")
  assert.notEqual(await login(), browser)
})

test("the browser cookie doesn't log anyone in", async (t) => {
  const { app, post, me } = await start(t)
  const browser = browserOf(await post("/api/setup", anna))!

  const headers = { cookie: browserCookie(anna.email, browser) }
  assert.equal((await app.inject({ url: "/api/me", headers })).statusCode, 401)
  assert.equal((await me(browser)).statusCode, 401)
  const wrong = { email: anna.email, password: loginKey("wrong password") }
  const res = await post("/api/login", wrong, { cookie: browserCookie(anna.email, browser) })
  assert.equal(res.statusCode, 401)
  assert.deepEqual(res.cookies, [])
})

test("the server makes the browser token itself, and never takes one from another account", async (t) => {
  const { post, superuser } = await start(t)
  await post("/api/setup", anna)
  const { ben, benBrowser } = await addBen(superuser)

  for (const token of ["made-up", "", benBrowser]) {
    const res = await post("/api/login", anna, { cookie: browserCookie(anna.email, token) })
    assert.equal(res.statusCode, 204)
    assert.ok(browserOf(res)!.length >= 43)
    assert.notEqual(browserOf(res), token)
  }

  const { rows } = await superuser.query("select encode(token_hash, 'hex') as hash from browsers where user_id = $1", [
    ben
  ])
  assert.deepEqual(rows, [{ hash: createHash("sha256").update(benBrowser).digest("hex") }])
})

test("people who take turns in one browser both stay remembered, and don't push out their other devices", async (t) => {
  const { post, superuser } = await start(t)
  await post("/api/setup", anna)
  await addBen(superuser)
  const jar = new Map<string, string>()
  const login = async (email: string) => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ")
    const res = await post("/api/login", { ...anna, name: undefined, email }, { cookie })
    assert.equal(res.statusCode, 204)
    for (const { name, value } of res.cookies) jar.set(name, value)
  }

  for (let i = 0; i < 3; i++) {
    await login(anna.email)
    await login("ben@example.com")
  }

  // For each of them, this browser and the one from before.
  const { rows } = await superuser.query("select count(*)::int from browsers group by user_id")
  assert.deepEqual(rows, [{ count: 2 }, { count: 2 }])
})

test("each user has at most 20 remembered browsers, and the one that logged in longest ago goes first", async (t) => {
  const { post, superuser } = await start(t)
  await post("/api/setup", anna)
  const { ben, household } = await addBen(superuser)
  await superuser.query("delete from browsers")
  const addBrowsers = (user: string) =>
    superuser.query(
      `insert into browsers select sha256(($1 || i)::bytea), $2, $1::uuid, now() + make_interval(days => i)
       from generate_series(1, 20) i`,
      [user, household]
    )
  const { rows } = await superuser.query("select id from users where email = $1", [anna.email])
  await addBrowsers(rows[0].id)
  await addBrowsers(ben)

  assert.equal((await post("/api/login", anna)).statusCode, 204)

  const left = async (user: string) =>
    (
      await superuser.query(
        `select round(extract(epoch from expires_at - now()) / 86400)::int as days
         from browsers where user_id = $1 order by 1`,
        [user]
      )
    ).rows.map((row) => row.days)
  const days = (from: number) => Array.from({ length: 21 - from }, (_, i) => from + i)
  assert.deepEqual(await left(rows[0].id), [...days(2), 180])
  assert.deepEqual(await left(ben), days(1))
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
  // The same name over plain HTTP, where anyone on the network can serve a page.
  assert.equal(await logout({ origin: "http://colota.example.com" }), 403)
  assert.equal(await logout({ origin: "https://colota.example.com" }), 204)
})

test("the user's own browser can send changes, also on this machine without HTTPS", async (t) => {
  const { app, post } = await start(t)
  const cookies = { "__Host-session": sessionOf(await post("/api/setup", anna))! }
  const rename = async (headers: Record<string, string>) =>
    (await app.inject({ method: "PATCH", url: "/api/me", cookies, payload: { name: "Anna" }, headers })).statusCode

  assert.equal(await rename({ "sec-fetch-site": "same-origin" }), 204)
  assert.equal(await rename({ host: "localhost:3000", origin: "http://localhost:3000" }), 204)
  assert.equal(await rename({ host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" }), 204)
})

test("another site's page can't read with the user's cookie, so it can't use up the user's read limit", async (t) => {
  const { app, post } = await start(t)
  const cookies = { "__Host-session": sessionOf(await post("/api/setup", anna))! }
  const read = async (site?: string) =>
    (await app.inject({ url: "/api/sessions", cookies, headers: site ? { "sec-fetch-site": site } : {} })).statusCode

  // One more than the reads a user has in 15 minutes.
  for (let i = 0; i <= 300; i++) assert.equal(await read(i % 2 ? "same-site" : "cross-site"), 403)

  // The page's own request, an address typed into the browser and a client that names no site.
  for (const site of ["same-origin", "none", undefined]) assert.equal(await read(site), 200)
  const link = await app.inject({ url: "/health", headers: { "sec-fetch-site": "cross-site" } })
  assert.equal(link.statusCode, 200, "a route without a login still answers a link from another site")
})

test("another site's page can't read a live link, so it can't use up the limit its viewers share", async (t) => {
  const { app } = await start(t)
  const read = async (site: string) =>
    (await app.inject({ url: "/api/live/AAAAAAAAAAAAAAAAAAAAAA", headers: { "sec-fetch-site": site } })).statusCode

  // One more than the reads a network has in 15 minutes.
  for (let i = 0; i <= 300; i++) assert.equal(await read(i % 2 ? "same-site" : "cross-site"), 403)

  assert.equal(await read("same-origin"), 404)
})

test("a connection that sends and reads nothing is closed, and a request can't take forever to arrive", async (t) => {
  const { app } = await start(t)

  // Longer than the 60 s the Immich search waits, so that request still gets its own answer.
  assert.equal(app.server.timeout, 90_000)
  // A phone on a throttled connection sends its 4 MiB at 64 kbit/s in about 9 minutes.
  assert.equal(app.server.requestTimeout, 1_200_000)
})

test("a login, session or browser check only opens its own row, and can't change it", async (t) => {
  const { post, pool } = await start(t)
  await post("/api/setup", anna)
  const household = randomUUID()
  const ben = randomUUID()
  const hash = "ab".repeat(32)
  await inHousehold(pool, household, async (client) => {
    await client.query("insert into households (id) values ($1)", [household])
    await client.query("insert into users values ($1, $2, 'Ben', 'ben@example.com', 'x', 'admin')", [ben, household])
    await client.query("insert into sessions values (decode($1, 'hex'), $2, $3, now() + interval '1 day')", [
      hash,
      household,
      ben
    ])
    await client.query("insert into browsers select token_hash, household_id, user_id, expires_at from sessions")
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
  const browser = await inScope(pool, "browser_hash", hash, async (client) => ({
    users: (await client.query("select 1 from users")).rowCount,
    sessions: (await client.query("select 1 from sessions")).rowCount,
    browsers: (await client.query("select user_id from browsers")).rows,
    changed: (await client.query("update browsers set expires_at = now()")).rowCount,
    deleted: (await client.query("delete from browsers")).rowCount
  }))
  const outside = [
    await pool.query("select 1 from users"),
    await pool.query("select 1 from sessions"),
    await pool.query("select 1 from browsers")
  ]

  assert.deepEqual(login, { users: [{ email: "ben@example.com" }], sessions: 0, changed: 0 })
  assert.deepEqual(session, { users: 0, sessions: [{ user_id: ben }], deleted: 0 })
  assert.deepEqual(browser, { users: 0, sessions: 0, browsers: [{ user_id: ben }], changed: 0, deleted: 0 })
  assert.deepEqual(
    outside.map((result) => result.rowCount),
    [0, 0, 0]
  )
})

test("an email belongs to one account, and a session or browser to its user's household", async (t) => {
  const { post, superuser } = await start(t)
  await post("/api/setup", anna)
  const household = randomUUID()
  await superuser.query("insert into households (id) values ($1)", [household])
  const addUser = (email: string) =>
    superuser.query("insert into users values ($1, $2, 'Ben', $3, 'x', 'user')", [randomUUID(), household, email])

  await assert.rejects(addUser(anna.email), /users_email_key/)
  await assert.rejects(addUser("Anna@example.com"), /users_email_check/)
  for (const table of ["sessions", "browsers"]) {
    await assert.rejects(
      superuser.query(`insert into ${table} select '\\x00', $1, id, now() from users`, [household]),
      /foreign key/
    )
  }
})

test("setup and login take a login key, never a typed password, and any name without control characters", async (t) => {
  const { post } = await start(t)
  const status = async (changes: object) => (await post("/api/setup", { ...anna, ...changes })).statusCode

  assert.equal(await status({ password: "correct horse battery staple" }), 400)
  assert.equal(await status({ password: anna.password.slice(0, -1) }), 400)
  assert.equal(await status({ password: Buffer.alloc(33).toString("base64") }), 400)
  // The same 32 bytes with a bit set after the last one: FORMATS.md gives every value one spelling.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  const loose = `${anna.password.slice(0, 42)}${alphabet[alphabet.indexOf(anna.password[42]) + 1]}=`
  assert.deepEqual(Buffer.from(loose, "base64"), Buffer.from(anna.password, "base64"))
  assert.equal(await status({ password: loose }), 400)
  assert.equal(await status({ name: "Anna\u0000" }), 400)
  assert.equal(await status({ name: "Änna 👋 O'Neil" }), 204)
  // Valid, so the server only refuses it because it is already set up.
  assert.equal(await status({ password: loginKey("another password") }), 409)
  assert.equal((await post("/api/login", { email: anna.email, password: "correct horse battery" })).statusCode, 400)
})

test("errors are problem details, and neither the answer nor the log holds what the user entered", async (t) => {
  const { post, pool } = await start(t)
  const log = t.mock.method(console, "error", () => {})

  const short = await post("/api/setup", { ...anna, password: "too short" })
  // PostgreSQL puts row values in `detail`.
  t.mock.method(pool, "query", async () => {
    throw Object.assign(new Error("broken"), { detail: `Key (email)=(${anna.email}) already exists.` })
  })
  const failed = await post("/api/login", anna)

  assert.equal(short.statusCode, 400)
  assert.match(String(short.headers["content-type"]), /^application\/problem\+json/)
  assert.equal(short.headers["cache-control"], "no-store")
  assert.ok(!short.body.includes("too short"))
  const { errorId, ...problem } = failed.json()
  assert.deepEqual(problem, { title: "Internal Server Error", status: 500 })
  assert.match(errorId, /^[0-9a-f]{8}$/)
  assert.equal(log.mock.callCount(), 1)
  // As console.error would print it.
  const logged = format(...log.mock.calls[0].arguments)
  assert.match(logged, /broken/)
  assert.ok(!logged.includes(anna.email))
})

test("a server error carries an ID that starts its log line, so a user's report leads the admin to it", async (t) => {
  const { post, pool } = await start(t)
  const log = t.mock.method(console, "error", () => {})
  const refused = (await post("/api/setup", { ...anna, password: "too short" })).json()
  t.mock.method(pool, "query", async () => {
    throw new Error("broken")
  })

  const first = (await post("/api/login", anna)).json()
  const second = (await post("/api/login", anna)).json()

  assert.match(first.errorId, /^[0-9a-f]{8}$/)
  assert.notEqual(first.errorId, second.errorId)
  assert.ok(format(...log.mock.calls[0].arguments).startsWith(`Error ${first.errorId}: Error: broken`))
  assert.ok(format(...log.mock.calls[1].arguments).startsWith(`Error ${second.errorId}:`))
  assert.equal(refused.status, 400)
  assert.equal("errorId" in refused, false)
})

test("a thrown value that isn't an Error still gets problem details and an ID in its log line", async (t) => {
  const { post, pool } = await start(t)
  const log = t.mock.method(console, "error", () => {})
  t.mock.method(pool, "query", async () => {
    throw null
  })

  const res = await post("/api/login", anna)
  const { errorId, ...problem } = res.json()

  assert.match(String(res.headers["content-type"]), /^application\/problem\+json/)
  assert.deepEqual(problem, { title: "Internal Server Error", status: 500 })
  assert.equal(format(...log.mock.calls[0].arguments), `Error ${errorId}: null`)
})
