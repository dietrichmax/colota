import assert from "node:assert/strict"
import crypto, { createHash, randomUUID } from "node:crypto"
import { syncBuiltinESMExports } from "node:module"
import { test, type TestContext } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { buildApp } from "../src/app.ts"
import { migrate } from "../src/db/database.ts"
import { VERSION } from "../src/version.ts"
import {
  countAccountAttempt,
  countBrowserAttempt,
  countNetworkAttempt,
  deleteEndedAttempts,
  loginSucceeded,
  networkOf
} from "../src/http/limits.ts"
import { createQueue } from "../src/http/queue.ts"
import { createDatabase } from "./database.ts"
import { loginKey } from "./loginKey.ts"

const anna = { name: "Anna", email: "anna@example.com", password: loginKey("correct horse battery") }

async function start(t: TestContext, options?: Parameters<typeof buildApp>[1]) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool, options)
  t.after(() => app.close())

  const post = (url: string, payload: object, remoteAddress = "192.0.2.1", headers = {}) =>
    app.inject({ method: "POST", url, payload, remoteAddress, headers })
  const login = (remoteAddress: string, email = anna.email, password = loginKey("wrong password")) =>
    post("/api/login", { email, password }, remoteAddress)
  /** Sets up Anna's account and returns the cookie that remembers this browser. */
  const setUp = async () => browserCookie(anna.email, browserOf(await post("/api/setup", anna, "192.0.2.200"))!)
  const loginWith = (cookie: string, password = anna.password, email = anna.email, remoteAddress = "203.0.113.5") =>
    post("/api/login", { email, password }, remoteAddress, { cookie })
  return { ...db, app, post, login, setUp, loginWith }
}

const browserOf = (res: { cookies: { name: string; value: string }[] }) =>
  res.cookies.find((cookie) => cookie.name.startsWith("__Host-browser-"))?.value
const browserCookie = (email: string, token: string) =>
  `__Host-browser-${createHash("sha256").update(email).digest("hex").slice(0, 16)}=${token}`

const statuses = (results: { statusCode: number }[], status: number) =>
  results.filter((res) => res.statusCode === status).length

const allowed = async (attempts: Promise<void>[]) =>
  (await Promise.allSettled(attempts)).filter((result) => result.status === "fulfilled").length

test("a network gets 10 attempts for an account in 15 minutes and can't lock out other networks", async (t) => {
  const { post, login, superuser } = await start(t)
  await post("/api/setup", anna)

  for (let i = 0; i < 10; i++) assert.equal((await login("203.0.113.5")).statusCode, 401)
  const blocked = await login("203.0.113.5", "ANNA@example.com", anna.password)
  const sessions = await superuser.query("select 1 from sessions")
  const owner = await login("198.51.100.1", anna.email, anna.password)
  // Trying again must not make the wait longer.
  await superuser.query("update attempts set ends_at = now() + interval '1 minute'")
  const again = await login("203.0.113.5")

  assert.equal(blocked.statusCode, 429)
  const wait = Number(blocked.headers["retry-after"])
  assert.ok(wait > 840 && wait <= 900, `${wait} s`)
  assert.deepEqual(blocked.cookies, [])
  // Only the one from setup: the password isn't even checked.
  assert.equal(sessions.rowCount, 1)
  assert.equal(owner.statusCode, 204)
  assert.equal(again.statusCode, 429)
  assert.ok(Number(again.headers["retry-after"]) <= 60)
})

test("attempts start again after 15 minutes, even if the old ones are not cleaned up yet", async (t) => {
  const { post, login, superuser } = await start(t)
  await post("/api/setup", anna)
  for (let i = 0; i < 11; i++) await login("203.0.113.5")
  await superuser.query("update attempts set ends_at = now() - interval '5 seconds'")

  for (let i = 0; i < 10; i++) assert.equal((await login("203.0.113.5")).statusCode, 401)
  const blocked = await login("203.0.113.5")

  assert.equal(blocked.statusCode, 429)
  assert.ok(Number(blocked.headers["retry-after"]) > 840)
})

test("an account gets 100 attempts from all networks, right logins count and blocked ones don't", async (t) => {
  const { post, login, pool, superuser } = await start(t)
  await post("/api/setup", anna)
  const from = (host: number) => countAccountAttempt(pool, anna.email, `198.51.100.${host}`)

  assert.equal(await allowed(Array.from({ length: 50 }, () => from(0))), 10)
  for (let host = 1; host < 89; host++) await from(host)
  for (let i = 0; i < 2; i++) {
    assert.equal((await login("203.0.113.5", "ANNA@example.com", anna.password)).statusCode, 204)
  }
  assert.equal((await login("203.0.113.5", "ANNA@example.com", anna.password)).statusCode, 429)
  assert.equal((await login("203.0.113.6", "ben@example.com")).statusCode, 401)
  // From setup and the two logins.
  assert.equal((await superuser.query("select 1 from sessions")).rowCount, 3)
})

test("trying while the whole account is blocked doesn't make the wait longer", async (t) => {
  const { post, login, pool, superuser } = await start(t)
  await post("/api/setup", anna)
  for (let host = 0; host < 100; host++) await countAccountAttempt(pool, anna.email, `198.51.100.${host}`)
  await superuser.query("update attempts set ends_at = now() + interval '1 minute'")

  for (let i = 0; i < 11; i++) {
    const res = await login("203.0.113.5", anna.email, anna.password)
    assert.equal(res.statusCode, 429)
    assert.ok(Number(res.headers["retry-after"]) <= 60)
  }
  // The account's attempts end, but not the newer ones of this network.
  await superuser.query("update attempts set ends_at = now() where ends_at < now() + interval '2 minutes'")

  assert.equal((await login("203.0.113.5", anna.email, anna.password)).statusCode, 204)
})

test("a right login clears its account's attempts from this network only", async (t) => {
  const { post, login, pool } = await start(t)
  await post("/api/setup", anna)
  for (let i = 0; i < 10; i++) await countAccountAttempt(pool, anna.email, "203.0.113.6")
  for (let i = 0; i < 10; i++) await countAccountAttempt(pool, "ben@example.com", "203.0.113.5")
  for (let i = 0; i < 9; i++) await countAccountAttempt(pool, anna.email, "203.0.113.5")

  assert.equal((await login("203.0.113.5", anna.email, anna.password)).statusCode, 204)

  const again = Array.from({ length: 11 }, () => countAccountAttempt(pool, anna.email, "203.0.113.5"))
  assert.equal(await allowed(again), 10)
  assert.equal((await login("203.0.113.6")).statusCode, 429)
  assert.equal((await login("203.0.113.5", "ben@example.com")).statusCode, 429)
})

test("the limits are the same for an email without an account", async (t) => {
  const { post, login } = await start(t)
  await post("/api/setup", anna)
  const attempts = async (address: string, email: string) => {
    const results = []
    for (let i = 0; i < 11; i++) {
      const res = await login(address, email)
      results.push([res.statusCode, res.body])
    }
    return results
  }

  assert.deepEqual(await attempts("203.0.113.5", "nobody@example.com"), await attempts("203.0.113.6", anna.email))
})

test("attempts sent at the same time can't get past any limit", async (t) => {
  const { post, login, pool } = await start(t)
  await post("/api/setup", anna)

  const results = await Promise.all(Array.from({ length: 20 }, () => login("203.0.113.5")))
  const network = await allowed(Array.from({ length: 60 }, () => countNetworkAttempt(pool, "203.0.113.9")))
  const account = await allowed(
    Array.from({ length: 150 }, (_, host) => countAccountAttempt(pool, "ben@example.com", `198.51.100.${host}`))
  )

  assert.equal(statuses(results, 401), 10)
  assert.equal(statuses(results, 429), 10)
  assert.equal(network, 30)
  assert.equal(account, 100)
})

test("a network gets 30 attempts for all accounts, and a right login only gives back its own", async (t) => {
  const { post, login, pool } = await start(t)
  await post("/api/setup", anna)
  for (let i = 0; i < 28; i++) await countNetworkAttempt(pool, "203.0.113.5")

  for (let i = 0; i < 3; i++) {
    assert.equal((await login("203.0.113.5", anna.email, anna.password)).statusCode, 204)
  }
  assert.equal((await login("203.0.113.5", "a@example.com")).statusCode, 401)
  assert.equal((await login("203.0.113.5", "b@example.com")).statusCode, 401)
  assert.equal((await login("203.0.113.5", anna.email, anna.password)).statusCode, 429)
  assert.equal((await login("203.0.113.6", "c@example.com")).statusCode, 401)
})

test("attempts for a blocked account still count for the network", async (t) => {
  const { post, login, pool } = await start(t)
  await post("/api/setup", anna)
  for (let i = 0; i < 10; i++) await countAccountAttempt(pool, anna.email, "203.0.113.5")

  for (let i = 0; i < 30; i++) assert.equal((await login("203.0.113.5")).statusCode, 429)

  assert.equal((await login("203.0.113.5", "ben@example.com")).statusCode, 429)
  assert.equal((await login("203.0.113.6", "ben@example.com")).statusCode, 401)
})

test("giving back an attempt never allows more than the limit", async (t) => {
  const { pool } = await start(t)

  for (let i = 0; i < 5; i++) await loginSucceeded(pool, anna.email, "203.0.113.5")
  await countNetworkAttempt(pool, "203.0.113.5")
  for (let i = 0; i < 5; i++) await loginSucceeded(pool, anna.email, "203.0.113.5")

  assert.equal(await allowed(Array.from({ length: 40 }, () => countNetworkAttempt(pool, "203.0.113.5"))), 30)
})

test("a remembered browser can log in while its network and the whole account are blocked", async (t) => {
  const { setUp, login, loginWith, pool, superuser } = await start(t)
  const cookie = await setUp()
  for (let i = 0; i < 10; i++) await countAccountAttempt(pool, anna.email, "203.0.113.5")
  for (let host = 0; host < 90; host++) await countAccountAttempt(pool, anna.email, `198.51.100.${host}`)
  for (let i = 0; i < 30; i++) await countNetworkAttempt(pool, "203.0.113.5")
  const counts = async () =>
    new Map(
      (await superuser.query("select encode(key, 'hex') as key, count from attempts")).rows.map((row) => [
        row.key,
        row.count
      ])
    )
  const before = await counts()

  assert.equal((await loginWith(cookie, loginKey("wrong password"))).statusCode, 401)
  assert.equal((await loginWith(cookie)).statusCode, 204)
  assert.equal((await loginWith(cookie, anna.password, "ANNA@example.com", "203.0.113.6")).statusCode, 204)

  // Only its own three attempts are new, so it doesn't lift the limits for anyone else either.
  const after = await counts()
  for (const [key, count] of before) assert.equal(after.get(key), count)
  const added = [...after].filter(([key]) => !before.has(key)).map(([, count]) => count)
  assert.deepEqual(added, [3])
  assert.equal((await login("203.0.113.5", anna.email, anna.password)).statusCode, 429)
  assert.equal((await login("203.0.113.6", anna.email, anna.password)).statusCode, 429)
})

test("a remembered browser gets 10 attempts from all its networks, and right logins count too", async (t) => {
  const { setUp, login, loginWith, superuser } = await start(t)
  const cookie = await setUp()
  const other = browserCookie(anna.email, browserOf(await login("198.51.100.1", anna.email, anna.password))!)

  for (let i = 0; i < 3; i++) assert.equal((await loginWith(cookie)).statusCode, 204)
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, host) =>
      loginWith(cookie, loginKey("wrong password"), anna.email, `198.51.100.${host}`)
    )
  )
  const sessions = await superuser.query("select 1 from sessions")
  const blocked = await loginWith(cookie)

  assert.equal(statuses(results, 401), 7)
  assert.equal(statuses(results, 429), 5)
  assert.equal(blocked.statusCode, 429)
  assert.deepEqual(blocked.cookies, [])
  const wait = Number(blocked.headers["retry-after"])
  assert.ok(wait > 840 && wait <= 900, `${wait} s`)
  assert.equal((await superuser.query("select 1 from sessions")).rowCount, sessions.rowCount)
  // Only this browser is blocked.
  assert.equal((await loginWith(other)).statusCode, 204)
  assert.equal((await login("203.0.113.5", anna.email, anna.password)).statusCode, 204)

  await superuser.query("update attempts set ends_at = now() - interval '1 second'")
  assert.equal((await loginWith(cookie)).statusCode, 204)
})

test("only a valid token gets around the other limits, and only for the account it was made for", async (t) => {
  const { setUp, loginWith, pool, superuser } = await start(t)
  const cookie = await setUp()
  // In the same household, so row-level security doesn't keep them apart.
  await superuser.query(
    "insert into users select $1, household_id, 'Ben', 'ben@example.com', password_hash, 'user' from users",
    [randomUUID()]
  )
  await superuser.query(
    `insert into browsers
     select sha256(token::bytea), household_id, id, ends_at
     from users, (values ('bens-browser', now() + interval '1 day'), ('expired', now())) as t (token, ends_at)
     where email = 'ben@example.com'`
  )
  for (let i = 0; i < 30; i++) await countNetworkAttempt(pool, "203.0.113.5")
  const token = cookie.split("=")[1]
  const statusWith = async (value: string, email: string) =>
    (await loginWith(value, loginKey("wrong"), email)).statusCode
  const status = (value: string, email: string) => statusWith(browserCookie(email, value), email)

  assert.equal(await status(token, anna.email), 401)
  assert.equal(await status("bens-browser", "ben@example.com"), 401)

  assert.equal(await status("bens-browser", anna.email), 429)
  assert.equal(await status(token, "ben@example.com"), 429)
  assert.equal(await status(token, "nobody@example.com"), 429)
  assert.equal(await status("expired", "ben@example.com"), 429)
  assert.equal(await status("made-up", anna.email), 429)
  assert.equal(await status("", anna.email), 429)
  assert.equal(await statusWith(`__Host-session=${token}`, anna.email), 429)
  // Another app on the domain could set this name.
  assert.equal(await statusWith(`\xa0${cookie}`, anna.email), 429)

  await superuser.query("delete from browsers")
  assert.equal(await status(token, anna.email), 429)
})

test("a login whose browser is forgotten in the meantime doesn't get a new token", async (t) => {
  const { setUp, loginWith, superuser } = await start(t)
  const cookie = await setUp()
  const checks = holdPasswordChecks(t)

  // As if other logins had pushed it out of the 20.
  const login = loginWith(cookie)
  for (let i = 0; i < 1000 && checks.most() < 1; i++) await sleep(10)
  assert.equal(checks.most(), 1)
  await superuser.query("delete from browsers")
  checks.finish()
  const res = await login

  // It only counted for the old token. A new one would bring 10 more attempts, again and again.
  assert.equal(res.statusCode, 204)
  assert.equal(browserOf(res), cookie.split("=")[1])
  assert.equal((await superuser.query("select 1 from browsers")).rowCount, 0)
  assert.notEqual(browserOf(await loginWith(cookie)), browserOf(res))
})

/** Password checks wait until `finish` is called. */
function holdPasswordChecks(t: TestContext) {
  const argon2 = crypto.argon2
  const held: (() => void)[] = []
  let holding = true
  let running = 0
  let most = 0
  t.mock.method(crypto, "argon2", ((algorithm, parameters, done) => {
    most = Math.max(most, ++running)
    const run = () =>
      argon2(algorithm, parameters, (error, key) => {
        running--
        done(error, key)
      })
    if (holding) held.push(run)
    else run()
  }) satisfies typeof argon2)
  // Makes `import { argon2 }` use the mock, and the real one again afterwards.
  syncBuiltinESMExports()
  const finish = () => {
    holding = false
    held.splice(0).forEach((run) => run())
  }
  t.after(() => {
    t.mock.restoreAll()
    syncBuiltinESMExports()
    // If the test failed, requests may still be waiting.
    finish()
  })
  return { most: () => most, finish }
}

/** Sends 30 logins while password checks are held, and waits until the full queue has refused 8 of them. */
async function fillQueue({ login }: Awaited<ReturnType<typeof start>>) {
  let refused = 0
  const logins = Array.from({ length: 30 }, (_, host) =>
    login(`198.51.100.${host}`, `${host}@example.com`).then((res) => {
      if (res.statusCode === 429) refused++
      return res
    })
  )
  // At most 10 seconds, so a broken queue fails the test instead of keeping it running.
  for (let i = 0; i < 1000 && refused < 8; i++) await sleep(10)
  return { results: Promise.all(logins), refused }
}

test("2 password checks run at once, 20 wait, and refused logins don't use up attempts", async (t) => {
  const server = await start(t)
  await server.post("/api/setup", anna)
  for (let i = 0; i < 30; i++) await countNetworkAttempt(server.pool, "203.0.113.7")
  const checks = holdPasswordChecks(t)

  const { results, refused } = await fillQueue(server)
  assert.equal(refused, 8)
  const full = []
  for (let i = 0; i < 31; i++) full.push(await server.login("203.0.113.5", anna.email, anna.password))
  const blocked = await server.login("203.0.113.7", anna.email, anna.password)
  checks.finish()
  const first = await results
  const after = await server.login("203.0.113.5", anna.email, anna.password)

  assert.equal(checks.most(), 2)
  assert.equal(statuses(first, 401), 22)
  for (const res of full) {
    assert.equal(res.statusCode, 429)
    assert.equal(res.json().detail, "Too many requests at once")
    assert.equal(res.headers["retry-after"], "1")
  }
  // A blocked network is refused before the queue, so it can't fill it.
  assert.equal(blocked.json().detail, "Too many attempts. Try again later")
  assert.equal(after.statusCode, 204)
})

test("a full queue doesn't use up a remembered browser's attempts, and a blocked browser can't fill it", async (t) => {
  const server = await start(t)
  const cookie = await server.setUp()
  const other = browserCookie(anna.email, browserOf(await server.login("192.0.2.9", anna.email, anna.password))!)
  for (let i = 0; i < 10; i++) await countBrowserAttempt(server.pool, other.split("=")[1])
  for (let i = 0; i < 30; i++) await countNetworkAttempt(server.pool, "203.0.113.5")
  const checks = holdPasswordChecks(t)

  const { results, refused } = await fillQueue(server)
  assert.equal(refused, 8)
  const full = []
  for (let i = 0; i < 11; i++) full.push(await server.loginWith(cookie))
  const blocked = await server.loginWith(other)
  checks.finish()
  await results

  for (const res of full) assert.equal(res.json().detail, "Too many requests at once")
  assert.equal(blocked.json().detail, "Too many attempts. Try again later")
  // The refused logins weren't given back to the network, so it is still blocked.
  assert.equal((await server.login("203.0.113.5", "ben@example.com")).statusCode, 429)
  assert.equal((await server.loginWith(cookie)).statusCode, 204)
})

/** Anna sets up the server and creates invite links. */
async function withInvites(server: Awaited<ReturnType<typeof start>>) {
  const setup = await server.post("/api/setup", anna, "192.0.2.200")
  const cookies = { "__Host-session": setup.cookies.find((cookie) => cookie.name === "__Host-session")!.value }
  const invite = async () => (await server.app.inject({ method: "POST", url: "/api/invites", cookies })).json()
  const cancel = (id: string) => server.app.inject({ method: "DELETE", url: `/api/invites/${id}`, cookies })
  const accept = (token: string, address = "192.0.2.1") =>
    server.post(
      "/api/invites/accept",
      { token, name: "Ben", email: "ben@example.com", password: anna.password },
      address
    )
  const check = (token: string, address: string) => server.post("/api/invites/check", { token }, address)
  return { invite, cancel, accept, check }
}

test("invite links count for the network, and a wrong, expired or cancelled one costs no password hash", async (t) => {
  const server = await start(t)
  const { invite, cancel, accept } = await withInvites(server)
  const [expired, cancelled] = [await invite(), await invite()]
  // After both are created, because creating an invite deletes expired ones.
  await server.superuser.query("update invites set expires_at = now() where id = $1", [expired.id])
  await cancel(cancelled.id)
  const checks = holdPasswordChecks(t)
  checks.finish()

  for (const token of [expired.token, cancelled.token])
    assert.equal((await accept(token, "203.0.113.5")).statusCode, 404)
  for (let i = 0; i < 28; i++) assert.equal((await accept(`guess ${i}`, "203.0.113.5")).statusCode, 404)
  const blocked = await accept("guess 30", "203.0.113.5")

  assert.equal(checks.most(), 0)
  assert.equal(blocked.statusCode, 429)
  assert.equal((await accept("guess 31", "203.0.113.6")).statusCode, 404)
})

test("checking an invite link counts for the network", async (t) => {
  const server = await start(t)
  const { invite, check } = await withInvites(server)
  const { token } = await invite()

  for (let i = 0; i < 30; i++) assert.equal((await check(`guess ${i}`, "203.0.113.5")).statusCode, 404)

  assert.equal((await check(token, "203.0.113.5")).statusCode, 429)
  assert.equal((await check(token, "203.0.113.6")).statusCode, 204)
})

test("a link that expires or is cancelled while its accept waits for the password check creates no account", async (t) => {
  const server = await start(t)
  const { invite, cancel, accept } = await withInvites(server)
  const [expiring, cancelled] = [await invite(), await invite()]
  const checks = holdPasswordChecks(t)

  const waiting = [accept(expiring.token), accept(cancelled.token, "192.0.2.2")]
  for (let i = 0; i < 1000 && checks.most() < 2; i++) await sleep(10)
  assert.equal(checks.most(), 2)
  await server.superuser.query("update invites set expires_at = now() where id = $1", [expiring.id])
  await cancel(cancelled.id)
  checks.finish()

  assert.deepEqual(
    (await Promise.all(waiting)).map((res) => res.statusCode),
    [404, 404]
  )
  assert.equal((await server.superuser.query("select 1 from users")).rowCount, 1)
})

test("accepting an invite uses the password queue, and a refused one gives back its attempt and keeps the link", async (t) => {
  const server = await start(t)
  const { invite, accept } = await withInvites(server)
  const { token } = await invite()
  // One attempt left, so a refusal that used it up would block the network.
  for (let i = 0; i < 29; i++) await countNetworkAttempt(server.pool, "192.0.2.1")
  const checks = holdPasswordChecks(t)

  const { results } = await fillQueue(server)
  const full = await accept(token)
  checks.finish()
  await results

  assert.equal(full.json().detail, "Too many requests at once")
  assert.equal((await accept(token)).statusCode, 204)
})

test("a password asked for again counts the network before the password queue and the account inside it", async (t) => {
  const server = await start(t)
  const setup = await server.post("/api/setup", anna, "192.0.2.200")
  const cookies = { "__Host-session": setup.cookies.find((cookie) => cookie.name === "__Host-session")!.value }
  const ask = (remoteAddress: string, password = anna.password) =>
    server.app.inject({
      method: "POST",
      url: "/api/account/wrapped-key",
      cookies,
      remoteAddress,
      payload: { password }
    })
  for (let i = 0; i < 30; i++) await countNetworkAttempt(server.pool, "203.0.113.7")
  const checks = holdPasswordChecks(t)

  const { results } = await fillQueue(server)
  const full = await ask("203.0.113.5")
  const blocked = await ask("203.0.113.7")
  checks.finish()
  await results

  assert.equal(full.json().detail, "Too many requests at once")
  // A blocked network is refused before the queue, so it can't fill it.
  assert.equal(blocked.json().detail, "Too many attempts. Try again later")
  // The refused request used up none of the account's 10 attempts from this network.
  for (let i = 0; i < 10; i++) assert.equal((await ask("203.0.113.5", loginKey(`guess ${i}`))).statusCode, 403)
})

test("setup uses the same password queue, and refused setups don't use up attempts", async (t) => {
  const server = await start(t)
  const checks = holdPasswordChecks(t)

  const { results } = await fillQueue(server)
  const full = []
  for (let i = 0; i < 31; i++) full.push(await server.post("/api/setup", anna))
  checks.finish()
  await results
  const after = await server.post("/api/setup", anna)

  for (const res of full) {
    assert.equal(res.statusCode, 429)
    assert.equal(res.json().detail, "Too many requests at once")
  }
  assert.equal(after.statusCode, 204)
})

test("all addresses of an IPv6 /64 count as one network, and every form of an IPv4 address as IPv4", async (t) => {
  const { pool } = await start(t)

  for (let i = 1; i <= 30; i++) await countNetworkAttempt(pool, `2001:db8:0:1::${i}`)
  await assert.rejects(countNetworkAttempt(pool, "2001:db8:0:1:ffff:ffff:ffff:ffff"), { statusCode: 429 })
  await countNetworkAttempt(pool, "2001:db8:0:2::1")

  const same = ["2001:db8::1", "2001:0db8:0000:0000:1:2:3:4", "2001:DB8:0:0::", "2001:db8::1%eth0"]
  assert.equal(new Set(same.map(networkOf)).size, 1)
  assert.notEqual(networkOf("2001:db8::1"), networkOf("2001:db8:0:1::1"))
  const forms = ["::ffff:192.0.2.1", "::ffff:c000:201", "0:0:0:0:0:ffff:192.0.2.1"]
  assert.deepEqual(forms.map(networkOf), Array(3).fill("192.0.2.1"))
})

test("an address that isn't valid is refused, so a port or a closed connection can't get around the limit", async (t) => {
  const { post, pool } = await start(t, { TRUST_PROXY: "10.0.0.1" })
  const through = async (forwarded: string) => {
    const headers = { "x-forwarded-for": forwarded }
    return (await post("/api/login", { email: anna.email, password: loginKey("wrong") }, "10.0.0.1", headers))
      .statusCode
  }

  assert.equal(await through("203.0.113.9:40001"), 400)
  assert.equal(await through("[2001:db8::1]:40001"), 400)
  assert.equal(await through("203.0.113.9"), 401)
  assert.equal(await through("fe80::1%br-1a2b"), 401)
  // Node has no address for a connection that is already closed.
  await assert.rejects(async () => countNetworkAttempt(pool, undefined as unknown as string), { statusCode: 400 })
})

test("clients can't choose their address, and behind a trusted proxy each one counts on its own", async (t) => {
  t.mock.method(console, "warn", () => {})
  const direct = await start(t)
  const proxied = await start(t, { TRUST_PROXY: "10.0.0.1, 172.16.0.0/12" })
  const attempt = async ({ post }: typeof direct, address: string, forwarded: string) => {
    const headers = { "x-forwarded-for": forwarded }
    return (await post("/api/setup", { ...anna, token: "wrong" }, address, headers)).statusCode
  }
  await direct.post("/api/setup", anna, "192.0.2.200")
  await proxied.post("/api/setup", anna, "192.0.2.200")

  for (let i = 0; i < 30; i++) assert.equal(await attempt(direct, "192.0.2.1", `203.0.113.${i}`), 409)
  assert.equal(await attempt(direct, "192.0.2.1", "203.0.113.99"), 429)

  // The client adds an address of its own choice, and the proxy adds the real one after it.
  for (let i = 0; i < 30; i++) {
    assert.equal(await attempt(proxied, "10.0.0.1", `198.51.100.${i}, 203.0.113.1`), 409)
  }
  assert.equal(await attempt(proxied, "10.0.0.1", "198.51.100.99, 203.0.113.1"), 429)
  assert.equal(await attempt(proxied, "172.16.5.5", "203.0.113.2"), 409)
  // Somebody who reaches the server without the proxy.
  assert.equal(await attempt(proxied, "203.0.113.1", "198.51.100.50"), 429)
})

test("a proxy that isn't trusted is reported once, without its address", async (t) => {
  const warn = t.mock.method(console, "warn", () => {})
  const { post } = await start(t, { TRUST_PROXY: "10.0.0.1" })
  const through = (address: string) =>
    post("/api/login", { email: anna.email }, address, { "x-forwarded-for": "203.0.113.9" })

  await post("/api/login", { email: anna.email }, "192.0.2.1")
  await through("10.0.0.1")
  // A client on the same computer as the proxy.
  await post("/api/login", { email: anna.email }, "10.0.0.1", { "x-forwarded-for": "10.0.0.1" })
  assert.equal(warn.mock.callCount(), 0)
  await through("192.0.2.1")
  await through("192.0.2.2")

  assert.equal(warn.mock.callCount(), 1)
  const [message] = warn.mock.calls[0].arguments
  assert.match(message, /TRUST_PROXY/)
  assert.ok(!message.includes("192.0.2") && !message.includes("203.0.113"))
})

test("a wrong proxy setting stops the server, also one that Fastify would read as another address", async (t) => {
  const { pool } = await start(t)

  for (const TRUST_PROXY of ["true", "1", "10.1", "0x7f.1", "proxy.example.com", "10.0.0.1,", "10.0.0.1:80"]) {
    assert.throws(() => buildApp(pool, { TRUST_PROXY }), /TRUST_PROXY needs/, TRUST_PROXY)
  }
  assert.throws(() => buildApp(pool, { TRUST_PROXY: "10.0.0.0/33" }), /invalid range/)
  for (const TRUST_PROXY of ["", "loopback", "10.0.0.1, fd00::/8", "uniquelocal,192.0.2.1", "::1"]) {
    buildApp(pool, { TRUST_PROXY })
  }
})

test("the cleanup deletes every ended attempt, skips locked ones and keeps the others", async (t) => {
  const { pool, superuser } = await start(t)
  await superuser.query(
    `insert into attempts select sha256(i::text::bytea), 1, now() - interval '1 minute' from generate_series(1, 2500) i`
  )
  await countNetworkAttempt(pool, "203.0.113.5")
  const other = await superuser.connect()
  await other.query("begin")
  await other.query("select 1 from attempts where key = sha256('7') for update")

  let left
  try {
    await deleteEndedAttempts(pool)
    left = await superuser.query("select ends_at > now() as current from attempts order by 1")
  } finally {
    await other.query("rollback")
    other.release()
  }

  assert.deepEqual(left.rows, [{ current: false }, { current: true }])
})

test("attempts are stored as hashes, in a table that skips the write-ahead log", async (t) => {
  const { setUp, login, loginWith, superuser } = await start(t)
  const cookie = await setUp()
  await login("203.0.113.77")
  await loginWith(cookie)

  const { rows } = await superuser.query("select a::text as row, encode(key, 'escape') as key from attempts a")
  const table = await superuser.query("select relpersistence from pg_class where relname = 'attempts'")

  // Two networks, the account, its pair and the browser.
  assert.equal(rows.length, 5)
  const stored = JSON.stringify(rows)
  for (const value of [anna.email, "203.0.113.77", cookie.split("=")[1]]) {
    assert.ok(!stored.includes(value) && !stored.includes(Buffer.from(value).toString("hex")))
  }
  assert.equal(table.rows[0].relpersistence, "u")
})

test("with a setup token, only someone who has it can set up the server, and it can't be guessed quickly", async (t) => {
  const token = "only-the-owner-knows".padEnd(256, "!")
  const { post } = await start(t, { COLOTA_SETUP_TOKEN: token })
  const setup = (changes: object, address?: string) => post("/api/setup", { ...anna, ...changes }, address)

  const without = await setup({})
  assert.equal(without.statusCode, 403)
  assert.ok(!without.body.includes("only-the-owner"))
  for (let i = 0; i < 29; i++) assert.equal((await setup({ token: `guess ${i}` })).statusCode, 403)
  assert.equal((await setup({ token })).statusCode, 429)
  assert.equal((await setup({ token: token.slice(0, -1) }, "192.0.2.2")).statusCode, 403)
  assert.equal((await setup({ token }, "192.0.2.2")).statusCode, 204)
})

test("an empty setup token counts as not set, and one that is too long stops the server", async (t) => {
  const { post, pool } = await start(t, { COLOTA_SETUP_TOKEN: "" })

  assert.equal((await post("/api/setup", anna)).statusCode, 204)
  assert.throws(() => buildApp(pool, { COLOTA_SETUP_TOKEN: "x".repeat(257) }), /at most 256 characters/)
})

test("the setup status tells a first visit to set up and whether it needs the token, and counts no attempt", async (t) => {
  const { app, post } = await start(t, { COLOTA_SETUP_TOKEN: "only-the-owner-knows" })
  const status = async () => (await app.inject({ url: "/api/setup", remoteAddress: "192.0.2.1" })).json()

  for (let i = 0; i < 40; i++)
    assert.deepEqual(await status(), { needed: true, needsToken: true, version: VERSION, restore: null })
  assert.equal((await post("/api/setup", { ...anna, token: "only-the-owner-knows" })).statusCode, 204)

  assert.deepEqual(await status(), { needed: false, needsToken: false, resetByMail: false })
})

test("a queue runs some tasks, lets some wait in order and refuses the rest, also after a task fails", async () => {
  const run = createQueue(2, 3)
  const finish: (() => void)[] = []
  const started: number[] = []
  const task = (id: number) =>
    run(async () => {
      started.push(id)
      await new Promise<void>((resolve) => finish.push(resolve))
      if (id === 1) throw new Error("failed")
      return id
    })
  const nextRound = () => new Promise((resolve) => setImmediate(resolve))

  const results = Promise.allSettled([1, 2, 3, 4, 5].map(task))
  await assert.rejects(task(6), { statusCode: 429, retryAfter: 1 })
  assert.deepEqual(started, [1, 2])
  finish.shift()!()
  await nextRound()
  assert.deepEqual(started, [1, 2, 3])
  while (finish.length) {
    finish.shift()!()
    await nextRound()
  }

  assert.deepEqual(
    (await results).map((result) => (result.status === "fulfilled" ? result.value : "failed")),
    ["failed", 2, 3, 4, 5]
  )
  const again = [task(7), task(8)]
  await nextRound()
  assert.deepEqual(started, [1, 2, 3, 4, 5, 7, 8])
  finish.forEach((resolve) => resolve())
  await Promise.all(again)
})
