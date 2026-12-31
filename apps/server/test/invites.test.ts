import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { buildApp } from "../src/app.ts"
import { inScope, migrate } from "../src/db/database.ts"
import { VERSION } from "../src/version.ts"
import { createDatabase } from "./database.ts"
import { loginKey } from "./loginKey.ts"

const anna = { name: "Anna", email: "anna@example.com", password: loginKey("correct horse battery") }
const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }

/** Anna sets up the server and is its admin. */
async function start(t: TestContext) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool)
  t.after(() => app.close())

  const setup = await app.inject({ method: "POST", url: "/api/setup", payload: anna })
  const sessionOf = (res: { cookies: { name: string; value: string }[] }) =>
    res.cookies.find((cookie) => cookie.name === "__Host-session")?.value
  const as = (session: string | undefined, method: "GET" | "POST" | "DELETE", url: string) =>
    app.inject({ method, url, cookies: session ? { "__Host-session": session } : undefined })
  const admin = sessionOf(setup)!
  const invite = async () => (await as(admin, "POST", "/api/invites")).json()
  const accept = (token: string, person: object = ben) =>
    app.inject({ method: "POST", url: "/api/invites/accept", payload: { token, ...person } })
  const check = (token: string) => app.inject({ method: "POST", url: "/api/invites/check", payload: { token } })
  return { ...db, app, admin, as, invite, accept, check, sessionOf }
}

test("an invited person joins the admin's household as a user and is logged in", async (t) => {
  const { as, invite, accept, sessionOf, superuser } = await start(t)

  const created = await invite()
  const res = await accept(created.token, { ...ben, email: "Ben@Example.com" })

  assert.equal(res.statusCode, 204)
  assert.ok(res.cookies.some((cookie) => cookie.name.startsWith("__Host-browser-")))
  assert.deepEqual((await as(sessionOf(res), "GET", "/api/me")).json(), {
    name: "Ben",
    email: ben.email,
    role: "user",
    version: VERSION,
    sendsMail: false
  })
  const { rows } = await superuser.query("select count(distinct household_id)::int as households from users")
  assert.deepEqual(rows, [{ households: 1 }])
  assert.equal((await accept(created.token, { ...ben, email: "carl@example.com" })).statusCode, 404)
})

test("a link can be checked without using it up, and a used, cancelled, expired or made-up one is refused", async (t) => {
  const { admin, as, invite, accept, check, superuser } = await start(t)
  const [used, cancelled, expired] = [await invite(), await invite(), await invite()]

  assert.equal((await check(used.token)).statusCode, 204)
  assert.equal((await check(used.token)).statusCode, 204)
  assert.equal((await accept(used.token)).statusCode, 204)
  await as(admin, "DELETE", `/api/invites/${cancelled.id}`)
  await superuser.query("update invites set expires_at = now() where id = $1", [expired.id])

  for (const token of [used.token, cancelled.token, expired.token, "made-up"])
    assert.equal((await check(token)).statusCode, 404)
})

test("an invite works for 7 days, and expired ones are neither listed nor kept", async (t) => {
  const { admin, as, invite, accept, superuser } = await start(t)

  const created = await invite()
  const days = (Date.parse(created.expiresAt) - Date.now()) / 86_400_000
  assert.ok(days > 6.99 && days <= 7, `${days} days`)
  assert.ok(created.token.length >= 43)
  assert.match(created.id, /^[0-9a-f-]{36}$/)

  await superuser.query("update invites set expires_at = now()")
  assert.deepEqual((await as(admin, "GET", "/api/invites")).json(), [])
  const open = await invite()

  assert.equal((await accept(created.token)).statusCode, 404)
  assert.deepEqual((await as(admin, "GET", "/api/invites")).json(), [{ id: open.id, expiresAt: open.expiresAt }])
  // Creating an invite deleted the expired one.
  assert.equal((await superuser.query("select 1 from invites")).rowCount, 1)
})

test("a cancelled invite no longer works", async (t) => {
  const { admin, as, invite, accept } = await start(t)
  const created = await invite()

  assert.equal((await as(admin, "DELETE", `/api/invites/${created.id}`)).statusCode, 204)

  assert.equal((await accept(created.token)).statusCode, 404)
  assert.equal((await as(admin, "DELETE", `/api/invites/${created.id}`)).statusCode, 404)
  assert.deepEqual((await as(admin, "GET", "/api/invites")).json(), [])
  assert.equal((await as(admin, "DELETE", "/api/invites/not-a-uuid")).statusCode, 400)
})

test("only admins can create, list and cancel invites", async (t) => {
  const { admin, as, invite, accept, sessionOf } = await start(t)
  const created = await invite()
  const user = sessionOf(await accept((await invite()).token))

  for (const session of [user, undefined]) {
    const status = session ? 403 : 401
    assert.equal((await as(session, "POST", "/api/invites")).statusCode, status)
    assert.equal((await as(session, "GET", "/api/invites")).statusCode, status)
    assert.equal((await as(session, "DELETE", `/api/invites/${created.id}`)).statusCode, status)
  }
  assert.equal((await as(admin, "GET", "/api/invites")).json().length, 1)
})

test("an admin can't see or cancel the invites of another household", async (t) => {
  const { admin, as, accept, superuser } = await start(t)
  const household = randomUUID()
  const id = randomUUID()
  await superuser.query("insert into households (id) values ($1)", [household])
  await superuser.query("insert into invites values ($1, sha256('other-invite'), $2, now() + interval '1 day')", [
    id,
    household
  ])

  assert.deepEqual((await as(admin, "GET", "/api/invites")).json(), [])
  assert.equal((await as(admin, "DELETE", `/api/invites/${id}`)).statusCode, 404)
  assert.equal((await superuser.query("select 1 from invites")).rowCount, 1)
  // The link itself still works, for the other household.
  assert.equal((await accept("other-invite")).statusCode, 204)
  const { rows } = await superuser.query("select household_id from users where email = $1", [ben.email])
  assert.deepEqual(rows, [{ household_id: household }])
})

test("two people with the same link can't both use it", async (t) => {
  const { invite, accept, superuser } = await start(t)
  const { token } = await invite()

  const results = await Promise.all(
    ["ben", "carl", "dora"].map((person) => accept(token, { ...ben, email: `${person}@example.com` }))
  )

  assert.deepEqual(results.map((res) => res.statusCode).sort(), [204, 404, 404])
  assert.equal((await superuser.query("select 1 from users")).rowCount, 2)
})

test("an email that is already in use is refused, and the invite still works for another one", async (t) => {
  const { invite, accept, superuser } = await start(t)
  const { token } = await invite()

  const taken = await accept(token, { ...ben, email: "ANNA@example.com" })
  const other = await accept(token)

  assert.equal(taken.statusCode, 409)
  assert.deepEqual(taken.cookies, [])
  assert.equal(other.statusCode, 204)
  assert.equal((await superuser.query("select 1 from users")).rowCount, 2)
})

test("accepting checks the name and password like setup, refuses a wrong token and ignores a role", async (t) => {
  const { invite, accept, superuser } = await start(t)
  const { token } = await invite()
  const status = async (changes: object, value = token) => (await accept(value, { ...ben, ...changes })).statusCode

  assert.equal(await status({ password: loginKey("x").repeat(11) }), 400)
  assert.equal(await status({ name: "Ben\u0000" }), 400)
  assert.equal(await status({}, "made-up"), 404)
  assert.equal(await status({}, token.slice(0, -1)), 404)
  assert.equal(await status({ role: "admin" }), 204)
  const { rows } = await superuser.query("select role from users where email = $1", [ben.email])
  assert.deepEqual(rows, [{ role: "user" }])
})

test("only a hash of the invite token is stored, and the link check only opens its own row", async (t) => {
  const { invite, pool, superuser } = await start(t)
  const created = await invite()
  await invite()
  const hash = createHash("sha256").update(created.token).digest("hex")

  const { rows } = await superuser.query("select encode(token_hash, 'hex') as hash from invites where id = $1", [
    created.id
  ])
  const seen = await inScope(pool, "invite_hash", hash, async (client) => ({
    invites: (await client.query("select id from invites")).rows,
    changed: (await client.query("update invites set expires_at = now()")).rowCount,
    deleted: (await client.query("delete from invites")).rowCount,
    users: (await client.query("select 1 from users")).rowCount
  }))

  assert.deepEqual(rows, [{ hash }])
  assert.deepEqual(seen, { invites: [{ id: created.id }], changed: 0, deleted: 0, users: 0 })
  assert.equal((await pool.query("select 1 from invites")).rowCount, 0)
})
