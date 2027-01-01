import assert from "node:assert/strict"
import crypto, { randomBytes, randomUUID } from "node:crypto"
import { syncBuiltinESMExports } from "node:module"
import { test, type TestContext } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { runAdminCommand, USAGE } from "../src/adminCommand.ts"
import { inScope } from "../src/db/database.ts"
import { countNetworkAttempt, countSessionRead } from "../src/http/limits.ts"
import { createResetByEmail } from "../src/accounts/passwordResets.ts"
import { readSettings } from "../src/settings.ts"
import { tokenFrom } from "../web/src/utils/tokenLink.ts"
import { loginKey } from "./loginKey.ts"
import { anna, makeBlock, start, waitingFor } from "./phone.ts"

const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
const newPassword = loginKey("a brand new password")
const WRAPPED = randomBytes(60).toString("base64")

type Response = { cookies: { name: string; value: string }[] }
const sessionOf = (res: Response) => res.cookies.find((cookie) => cookie.name === "__Host-session")?.value

/** Anna runs the server with her recording phone, and Ben joined through an invite. */
async function resetting(t: TestContext) {
  const server = await start(t)
  const { app, session } = server
  const asAnna = (method: "GET" | "POST", url: string, payload?: object) =>
    app.inject({ method, url, payload, cookies: { "__Host-session": session } })
  const accepted = await app.inject({
    method: "POST",
    url: "/api/invites/accept",
    payload: { token: (await asAnna("POST", "/api/invites")).json().token, ...ben }
  })
  const benSession = sessionOf(accepted)!
  const benBrowser = accepted.cookies.find((cookie) => cookie.name.startsWith("__Host-browser-"))!.value
  const users: { id: string; email: string }[] = (await asAnna("GET", "/api/users")).json()
  const idOf = (email: string) => users.find((user) => user.email === email)!.id
  const linkFor = async (email: string, as = session) =>
    app.inject({
      method: "POST",
      url: `/api/users/${idOf(email)}/password-reset`,
      cookies: { "__Host-session": as }
    })
  const emailOf = (token: string, remoteAddress?: string) =>
    app.inject({ method: "POST", url: "/api/password-reset/email", payload: { token }, remoteAddress })
  const reset = (token: string, password = newPassword, remoteAddress?: string) =>
    app.inject({ method: "POST", url: "/api/password-reset", payload: { token, password }, remoteAddress })
  const login = (email: string, password: string) =>
    app.inject({ method: "POST", url: "/api/login", payload: { email, password } })
  const storeWrapped = (password = anna.password) =>
    app.inject({
      method: "PUT",
      url: "/v1/account/wrapped-key",
      headers: { authorization: `Bearer ${server.token}` },
      payload: { password, wrappedKey: WRAPPED }
    })
  const wrappedKey = async () =>
    (await app.inject({ url: "/v1/account", headers: { authorization: `Bearer ${server.token}` } })).json().wrappedKey
  return {
    ...server,
    asAnna,
    benSession,
    benBrowser,
    users,
    idOf,
    linkFor,
    emailOf,
    reset,
    login,
    storeWrapped,
    wrappedKey
  }
}

/** Counts password hashes and can hold the next ones, so a test can tell a refusal before the hash from one after it. */
function watchHashes(t: TestContext) {
  const argon2 = crypto.argon2
  const held: (() => void)[] = []
  let holding = 0
  let count = 0
  t.mock.method(crypto, "argon2", ((...args: Parameters<typeof argon2>) => {
    count++
    if (holding > 0) {
      holding--
      held.push(() => argon2(...args))
    } else argon2(...args)
  }) as typeof argon2)
  syncBuiltinESMExports()
  const release = () => {
    holding = 0
    held.splice(0).forEach((run) => run())
  }
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    release()
  })
  return { count: () => count, hold: (hashes = Infinity) => (holding = hashes), release }
}

test("a reset link from the container sets a new password and ends every old session, browser and the wrapped key", async (t) => {
  const server = await resetting(t)
  const { app, session, browser, superuser, emailOf, reset, login, storeWrapped, wrappedKey } = server
  assert.equal((await storeWrapped()).statusCode, 204)
  assert.equal(await wrappedKey(), true)
  const kept = await app.inject({
    method: "PUT",
    url: "/api/session/kept-key",
    cookies: { "__Host-session": session },
    payload: { keptKey: randomBytes(60).toString("base64") }
  })
  assert.equal(kept.statusCode, 204)
  const other = sessionOf(await login(anna.email, anna.password))!
  await server.asAnna("POST", "/api/pairings")
  const bensCode = await app.inject({
    method: "POST",
    url: "/api/pairings",
    cookies: { "__Host-session": server.benSession }
  })
  assert.equal(bensCode.statusCode, 201)

  const printed = await runAdminCommand(
    server.pool,
    ["reset-password", "ANNA@example.com"],
    readSettings({ COLOTA_URL: "https://colota.example.com" })
  )
  const link = new URL(printed.split("\n")[1])
  const { kind, token } = tokenFrom(link.hash)!
  assert.equal(link.origin, "https://colota.example.com")
  assert.equal(kind, "reset")
  assert.deepEqual((await emailOf(token)).json(), { email: anna.email })
  const res = await reset(token)

  assert.equal(res.statusCode, 204)
  const ofAnna = "where user_id = (select id from users where email = $1)"
  const stored = async (query: string) => (await superuser.query(query, [anna.email])).rows
  assert.deepEqual(await stored(`select kept_key from sessions ${ofAnna}`), [{ kept_key: null }])
  assert.equal((await stored(`select 1 from browsers ${ofAnna}`)).length, 1)
  assert.equal(
    (await superuser.query("select 1 from browsers where token_hash = sha256($1::bytea)", [browser])).rowCount,
    0
  )
  assert.deepEqual(await stored(`select 1 from pairings ${ofAnna}`), [])
  assert.deepEqual(await stored(`select wrapped_key from account_keys ${ofAnna}`), [{ wrapped_key: null }])
  // Ben's account is untouched.
  assert.equal((await app.inject({ url: "/api/me", cookies: { "__Host-session": server.benSession } })).statusCode, 200)
  const benRows = async (table: string) =>
    (
      await superuser.query(`select 1 from ${table} where user_id = (select id from users where email = $1)`, [
        ben.email
      ])
    ).rowCount
  assert.equal(
    (await superuser.query("select 1 from browsers where token_hash = sha256($1::bytea)", [server.benBrowser]))
      .rowCount,
    1
  )
  assert.equal(await benRows("pairings"), 1)
  const fresh = sessionOf(res)!
  assert.equal((await app.inject({ url: "/api/me", cookies: { "__Host-session": fresh } })).statusCode, 200)
  for (const old of [session, other]) {
    assert.equal((await app.inject({ url: "/api/me", cookies: { "__Host-session": old } })).statusCode, 401)
  }
  assert.equal((await login(anna.email, anna.password)).statusCode, 401)
  assert.equal((await login(anna.email, newPassword)).statusCode, 204)

  // The phone keeps recording, and the browser reads again once the phone wraps the key with the new password.
  assert.deepEqual(await server.results([makeBlock(server.phone)]), ["stored"])
  const unlockable = async () =>
    (await app.inject({ url: "/api/account", cookies: { "__Host-session": fresh } })).json().unlockable
  assert.equal(await unlockable(), false)
  assert.equal(await wrappedKey(), false, "the phone learns that it must wrap the key again")
  assert.equal((await storeWrapped()).statusCode, 403)
  assert.equal((await storeWrapped(newPassword)).statusCode, 204)
  assert.equal(await unlockable(), true)
  assert.equal(await wrappedKey(), true)
})

test("a used, replaced, expired or made-up link is refused before any password is hashed", async (t) => {
  const { linkFor, emailOf, pool, reset, superuser } = await resetting(t)
  const replaced = (await linkFor(ben.email)).json()
  const used = (await linkFor(ben.email)).json()
  assert.equal((await reset(used.token)).statusCode, 204)
  // Anna's, so no newer link of Ben's replaces the used one.
  const expired = (await createResetByEmail(pool, anna.email))!
  const { rows } = await superuser.query(
    "select extract(epoch from expires_at - now())::float / 60 as minutes from password_resets"
  )
  assert.equal(rows.length, 1)
  assert.ok(rows[0].minutes > 59.9 && rows[0].minutes <= 60, `${rows[0].minutes} minutes`)
  await superuser.query("update password_resets set expires_at = now() where token_hash = sha256($1::bytea)", [
    expired.token
  ])
  const hashes = watchHashes(t)

  for (const token of [replaced.token, used.token, expired.token, "made-up", used.token.slice(0, -1)]) {
    assert.equal((await emailOf(token)).statusCode, 404)
    assert.equal((await reset(token, loginKey("yet another password"))).statusCode, 404)
  }

  assert.equal(hashes.count(), 0)
})

test("a link that is replaced or expires while its reset waits for the password hash changes nothing", async (t) => {
  const { linkFor, reset, login, pool, superuser } = await resetting(t)
  const [bens, annas] = [(await linkFor(ben.email)).json(), (await createResetByEmail(pool, anna.email))!]
  const hashes = watchHashes(t)

  hashes.hold()
  const waiting = [reset(bens.token), reset(annas.token, newPassword, "192.0.2.2")]
  for (let i = 0; i < 1000 && hashes.count() < 2; i++) await sleep(10)
  await createResetByEmail(pool, ben.email)
  await superuser.query("update password_resets set expires_at = now() where token_hash = sha256($1::bytea)", [
    annas.token
  ])
  hashes.release()

  assert.deepEqual(
    (await Promise.all(waiting)).map((res) => res.statusCode),
    [404, 404]
  )
  assert.equal((await login(ben.email, ben.password)).statusCode, 204)
  assert.equal((await login(anna.email, anna.password)).statusCode, 204)
})

test("two people with the same link can't both set a password", async (t) => {
  const { linkFor, reset, login, superuser } = await resetting(t)
  const { token } = (await linkFor(ben.email)).json()
  const passwords = ["first new password", "second new password"].map(loginKey)
  const blocker = await superuser.connect()
  let waiting
  try {
    await blocker.query("begin")
    await blocker.query("lock table password_resets in exclusive mode")
    waiting = passwords.map((password, i) => reset(token, password, `192.0.2.${i + 1}`))
    // Both found the link and wait to use it up.
    await waitingFor(superuser, "%delete from password_resets where token_hash%", 2)
    await blocker.query("commit")
  } finally {
    blocker.release()
  }

  assert.deepEqual((await Promise.all(waiting)).map((res) => res.statusCode).sort(), [204, 404])
  const logins = await Promise.all(passwords.map((password) => login(ben.email, password)))
  assert.deepEqual(logins.map((res) => res.statusCode).sort(), [204, 401])
})

test("only an admin creates a link, for another user of their own household", async (t) => {
  const { app, asAnna, benSession, idOf, linkFor, superuser, reset, login } = await resetting(t)
  const household = randomUUID()
  const stranger = randomUUID()
  await superuser.query("insert into households (id) values ($1)", [household])
  await superuser.query("insert into users values ($1, $2, 'Carl', 'carl@example.com', 'x', 'admin')", [
    stranger,
    household
  ])
  assert.equal((await linkFor(anna.email, benSession)).statusCode, 403)
  assert.equal((await app.inject({ url: "/api/users", cookies: { "__Host-session": benSession } })).statusCode, 403)
  assert.equal((await app.inject({ url: "/api/users" })).statusCode, 401)
  const other = await asAnna("POST", `/api/users/${stranger}/password-reset`)
  assert.equal(other.statusCode, 404)
  assert.equal((await asAnna("POST", `/api/users/${randomUUID()}/password-reset`)).statusCode, 404)
  // An admin's own link would change their password without the old one.
  assert.equal((await linkFor(anna.email)).statusCode, 404)
  const upperCase = idOf(anna.email).toUpperCase()
  assert.equal((await asAnna("POST", `/api/users/${upperCase}/password-reset`)).statusCode, 404)
  assert.equal((await superuser.query("select 1 from password_resets")).rowCount, 0)

  const created = await linkFor(ben.email)
  assert.equal(created.statusCode, 201)
  assert.equal((await reset(created.json().token)).statusCode, 204)
  assert.equal((await login(ben.email, newPassword)).statusCode, 204)
  assert.deepEqual(
    (await asAnna("GET", "/api/users")).json().map((user: object) => Object.keys(user).sort()),
    [
      ["email", "id", "name", "role"],
      ["email", "id", "name", "role"]
    ]
  )
})

test("using a link counts for the network", async (t) => {
  const { linkFor, emailOf, reset, pool } = await resetting(t)
  const { token } = (await linkFor(ben.email)).json()
  for (let i = 0; i < 30; i++) await countNetworkAttempt(pool, "203.0.113.5")

  assert.equal((await emailOf(token, "203.0.113.5")).statusCode, 429)
  assert.equal((await reset(token, newPassword, "203.0.113.5")).statusCode, 429)
  assert.equal((await emailOf(token, "203.0.113.6")).statusCode, 200)
})

test("listing users and creating a link count as session reads", async (t) => {
  const { asAnna, linkFor, pool, superuser } = await resetting(t)
  const { rows } = await superuser.query("select id from users where email = $1", [anna.email])
  await assert.rejects(async () => {
    for (;;) await countSessionRead(pool, rows[0].id)
  })

  assert.equal((await asAnna("GET", "/api/users")).statusCode, 429)
  assert.equal((await linkFor(ben.email)).statusCode, 429)
})

/** Anna acts with her old password while a reset link changes it, between her password check and the act. */
async function resetDuring(
  t: TestContext,
  act: (server: Awaited<ReturnType<typeof resetting>>) => Promise<Response & { statusCode: number }>
) {
  const server = await resetting(t)
  const { token } = (await createResetByEmail(server.pool, anna.email))!
  const hashes = watchHashes(t)
  hashes.hold(1)
  const acting = act(server)
  for (let i = 0; i < 1000 && hashes.count() < 1; i++) await sleep(10)
  assert.equal((await server.reset(token)).statusCode, 204)
  hashes.release()
  return { ...server, res: await acting }
}

test("a login whose password is changed while it is checked gets no session", async (t) => {
  const { res, superuser } = await resetDuring(t, ({ login }) => login(anna.email, anna.password))

  assert.equal(res.statusCode, 401)
  assert.equal(sessionOf(res), undefined)
  const { rowCount } = await superuser.query(
    "select 1 from sessions where user_id = (select id from users where email = $1)",
    [anna.email]
  )
  assert.equal(rowCount, 1, "only the reset's own session")
})

test("a reset that comes while a checked login writes its session waits for it, then ends that session", async (t) => {
  const { login, reset, app, pool, superuser } = await resetting(t)
  const { token } = (await createResetByEmail(pool, anna.email))!
  const blocker = await superuser.connect()
  let loggedIn, done
  try {
    await blocker.query("begin")
    await blocker.query("lock table sessions in exclusive mode")
    loggedIn = login(anna.email, anna.password)
    await waitingFor(superuser, "%delete from sessions where expires_at%")
    done = reset(token)
    await waitingFor(superuser, "%update users set password_hash%")
    await blocker.query("commit")
  } finally {
    blocker.release()
  }

  const res = await loggedIn
  assert.equal(res.statusCode, 204)
  assert.equal((await done).statusCode, 204)
  assert.equal((await app.inject({ url: "/api/me", cookies: { "__Host-session": sessionOf(res)! } })).statusCode, 401)
})

for (const [what, table, ask] of [
  ["pairing code", "pairings", ({ asAnna }) => asAnna("POST", "/api/pairings")],
  ["reset link", "password_resets", ({ linkFor }) => linkFor(ben.email)]
] satisfies [string, string, (server: Awaited<ReturnType<typeof resetting>>) => Promise<{ statusCode: number }>][]) {
  test(`a ${what} asked for while the session ends is refused, so nobody signed out keeps one`, async (t) => {
    const server = await resetting(t)
    const ending = await server.superuser.connect()
    let asked
    try {
      await ending.query("begin")
      await ending.query("delete from sessions where user_id = (select id from users where email = $1)", [anna.email])
      asked = ask(server)
      await waitingFor(server.superuser, "%from sessions where token_hash%for key share%")
      await ending.query("commit")
    } finally {
      ending.release()
    }

    assert.equal((await asked).statusCode, 401)
    assert.equal((await server.superuser.query(`select 1 from ${table}`)).rowCount, 0)
  })
}

test("a login change checked with a password that a reset changes meanwhile changes nothing", async (t) => {
  const changed = await resetDuring(t, ({ asAnna }) =>
    asAnna("POST", "/api/me/login", {
      password: anna.password,
      email: "anna@mail.example.org",
      newPassword: loginKey("a third password"),
      wrappedKey: WRAPPED
    })
  )

  // The reset ended the session the change came with.
  assert.equal(changed.res.statusCode, 401)
  assert.equal(sessionOf(changed.res), undefined)
  assert.equal((await changed.login(anna.email, newPassword)).statusCode, 204)
  const { rows } = await changed.superuser.query("select wrapped_key from account_keys")
  assert.deepEqual(rows, [{ wrapped_key: null }])
})

test("a wrapped key store that waits for a reset is refused, since the password it was checked with is gone", async (t) => {
  const { pool, reset, storeWrapped, superuser } = await resetting(t)
  const { token } = (await createResetByEmail(pool, anna.email))!
  const blocker = await superuser.connect()
  let stored, done
  try {
    await blocker.query("begin")
    await blocker.query("select 1 from account_keys for update")
    done = reset(token)
    await waitingFor(superuser, "%account_keys set wrapped_key = null%")
    stored = storeWrapped()
    await waitingFor(superuser, "%for update of a%")
    await blocker.query("commit")
  } finally {
    blocker.release()
  }

  assert.equal((await done).statusCode, 204)
  assert.equal((await stored).statusCode, 409)
  const { rows } = await superuser.query("select wrapped_key from account_keys")
  assert.deepEqual(rows, [{ wrapped_key: null }])
})

test("a reset waits for a wrapped key store instead of deadlocking with it, and leaves no wrapped key", async (t) => {
  const { pool, reset, storeWrapped, superuser } = await resetting(t)
  const { token } = (await createResetByEmail(pool, anna.email))!
  const blocker = await superuser.connect()
  let stored, done
  try {
    await blocker.query("begin")
    await blocker.query("select 1 from account_keys for update")
    stored = storeWrapped()
    await waitingFor(superuser, "%for update of a%")
    done = reset(token)
    await waitingFor(superuser, "%account_keys set wrapped_key = null%")
    await blocker.query("commit")
  } finally {
    blocker.release()
  }

  assert.equal((await stored).statusCode, 204)
  assert.equal((await done).statusCode, 204)
  const { rows } = await superuser.query("select wrapped_key from account_keys")
  assert.deepEqual(rows, [{ wrapped_key: null }])
})

test("only a hash of the reset token is stored, and the link check only opens its own row", async (t) => {
  const { linkFor, pool, superuser } = await resetting(t)
  const { token } = (await linkFor(ben.email)).json()
  await createResetByEmail(pool, anna.email)
  const hash = crypto.createHash("sha256").update(token).digest("hex")

  const { rows } = await superuser.query(
    "select encode(token_hash, 'hex') as hash from password_resets join users on users.id = user_id where email = $1",
    [ben.email]
  )
  const seen = await inScope(pool, "reset_hash", hash, async (client) => ({
    resets: (await client.query("select 1 from password_resets")).rowCount,
    changed: (await client.query("update password_resets set expires_at = now()")).rowCount,
    deleted: (await client.query("delete from password_resets")).rowCount,
    users: (await client.query("select 1 from users")).rowCount
  }))

  assert.deepEqual(rows, [{ hash }])
  assert.deepEqual(seen, { resets: 1, changed: 0, deleted: 0, users: 0 })
})

test("the container command needs the email, names an unknown one and without COLOTA_URL says what goes in front", async (t) => {
  const { pool, emailOf } = await resetting(t)
  const run = (...args: string[]) => runAdminCommand(pool, args, readSettings({}))

  for (const args of [[], ["reset-password"], ["delete-user", anna.email], ["reset-password", anna.email, "extra"]]) {
    await assert.rejects(run(...args), { message: USAGE })
  }
  await assert.rejects(run("reset-password", "nobody@example.com"), /No account/)

  const [, link, hint] = (await run("reset-password", anna.email)).split("\n")
  const { token } = tokenFrom(link.slice(1))!
  assert.ok(link.startsWith("/#reset="), link)
  assert.match(hint, /server's address in front/)
  assert.ok(hint.includes(`https://colota.example.com${link}`), hint)
  assert.equal((await emailOf(token)).statusCode, 200)
})

test("COLOTA_URL takes only an origin, over HTTPS or over HTTP to this machine", () => {
  const urlOf = (COLOTA_URL: string) => readSettings({ COLOTA_URL }).url
  assert.equal(urlOf("https://colota.example.com"), "https://colota.example.com")
  assert.equal(urlOf("https://Colota.example.com:8443/"), "https://colota.example.com:8443")
  for (const local of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
    assert.equal(urlOf(local), local)
  }
  assert.equal(readSettings({}).url, undefined)
  for (const wrong of [
    "colota.example.com",
    "http://colota.example.com",
    "http://192.168.1.2:3000",
    "ftp://colota.example.com",
    "https://colota.example.com/colota",
    "https://colota.example.com/?a=1",
    "https://colota.example.com/#reset=x",
    "https://anna@colota.example.com"
  ]) {
    assert.throws(() => urlOf(wrong), /COLOTA_URL needs/, wrong)
  }
})
