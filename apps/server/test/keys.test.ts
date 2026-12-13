import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { test, type TestContext } from "node:test"
import { buildApp } from "../src/app.ts"
import { migrate } from "../src/db/database.ts"
import { registerAccount } from "../src/accounts/keys.ts"
import { countUpload } from "../src/http/limits.ts"
import { createDatabase } from "./database.ts"
import { loginKey } from "./loginKey.ts"

const anna = { name: "Anna", email: "anna@example.com", password: loginKey("correct horse battery") }

/** What a phone registers: the account ID and its phone ID, drawn at random, and the key check of its seed. */
const newPhone = () => ({
  account: randomBytes(16).toString("base64"),
  device: randomBytes(16).toString("base64"),
  keyCheck: randomBytes(32).toString("base64")
})

/** Anna sets up the server and can pair phones. */
async function start(t: TestContext) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool)
  t.after(() => app.close())

  const setup = await app.inject({ method: "POST", url: "/api/setup", payload: anna })
  const session = setup.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  const pairPhone = async (name = "Pixel 7") => {
    const { code } = (
      await app.inject({
        method: "POST",
        url: "/api/pairings",
        cookies: { "__Host-session": session },
        payload: { password: anna.password }
      })
    ).json()
    return (await app.inject({ method: "POST", url: "/v1/pair", payload: { code, name } })).json().token as string
  }
  const register = (token: string, payload: object) =>
    app.inject({ method: "POST", url: "/v1/account", headers: { authorization: `Bearer ${token}` }, payload })
  return { ...db, app, pairPhone, register }
}

test("the first phone registers the account, its key check and its own phone ID", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const token = await pairPhone()
  const phone = newPhone()

  const first = await register(token, phone)
  const again = await register(token, phone)

  assert.equal(first.statusCode, 201)
  assert.equal(first.body, "")
  // Sending the same registration again is safe, for a phone that lost the first answer.
  assert.equal(again.statusCode, 200)
  const { rows } = await superuser.query(
    `select encode(account_id, 'base64') as account, encode(device_identity, 'base64') as device,
       encode(key_check, 'base64') as "keyCheck"
     from account_keys`
  )
  assert.deepEqual(rows, [phone])
  const devices = await superuser.query("select encode(identity, 'base64') as identity from devices")
  assert.deepEqual(devices.rows, [{ identity: phone.device }])
})

test("a phone that registers again while the first request still runs is told it is registered", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const token = await pairPhone()
  const phone = newPhone()
  // Holding the account's row back makes both requests arrive before either one is stored.
  const lock = await superuser.connect()
  await lock.query("begin")
  await lock.query("lock table account_keys in share row exclusive mode")

  const pending = Promise.all([register(token, phone), register(token, phone)])
  await new Promise((resolve) => setTimeout(resolve, 300))
  await lock.query("commit")
  lock.release()
  const results = await pending

  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 201])
})

test("each value must be its exact length in its one base64 form, and unknown fields are refused", async (t) => {
  const { app, pairPhone, register, superuser } = await start(t)
  const token = await pairPhone()
  const phone = newPhone()
  const status = async (payload: object) => (await register(token, payload)).statusCode

  for (const changes of [
    { account: randomBytes(15).toString("base64") },
    { device: randomBytes(17).toString("base64") },
    { keyCheck: randomBytes(31).toString("base64") },
    // The same 16 bytes as AAAAAAAAAAAAAAAAAAAAAA==, written another way, would be a second ID for one account.
    { account: "AAAAAAAAAAAAAAAAAAAAAB==" },
    { device: "%%%" },
    // An app from before the account key, which sent a signed card.
    { card: "AAAA" }
  ]) {
    assert.equal(await status({ ...phone, ...changes }), 400, JSON.stringify(changes))
  }
  const { keyCheck: _, ...withoutCheck } = phone
  assert.equal(await status(withoutCheck), 400)
  assert.equal((await app.inject({ method: "POST", url: "/v1/account", payload: phone })).statusCode, 401)
  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 0)
  assert.equal(await status(phone), 201)
})

test("an account's keys can't be replaced, and a second phone can't take over by registering", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const first = await pairPhone()
  const second = await pairPhone("Tablet")
  const original = newPhone()
  await register(first, original)
  const other = newPhone()

  assert.equal((await register(first, other)).statusCode, 409)
  assert.equal((await register(second, other)).statusCode, 409)
  // Not even with the account's own registration: it names the first phone.
  assert.equal((await register(second, original)).statusCode, 409)
  const { rows } = await superuser.query("select encode(key_check, 'base64') as check from account_keys")
  assert.deepEqual(rows, [{ check: original.keyCheck }])
  assert.equal((await superuser.query("select 1 from devices where identity is not null")).rowCount, 1)
})

test("two phones registering at the same time leave one account", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const tokens = [await pairPhone(), await pairPhone("Tablet")]

  const results = await Promise.all(tokens.map((token) => register(token, newPhone())))

  assert.deepEqual(results.map((res) => res.statusCode).sort(), [201, 409])
  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 1)
  assert.equal((await superuser.query("select 1 from devices where identity is not null")).rowCount, 1)
})

test("a device removed while it registers leaves no keys behind", async (t) => {
  const { pairPhone, pool, superuser } = await start(t)
  await pairPhone()
  const { rows } = await superuser.query(
    `select id, household_id as "householdId", user_id as "userId", name from devices`
  )
  await superuser.query("delete from devices")

  await assert.rejects(registerAccount(pool, rows[0], newPhone()), { statusCode: 401 })

  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 0)
})

test("account and phone IDs chosen by phones are unique on the whole server", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const phone = newPhone()
  await register(await pairPhone(), phone)
  const household = randomUUID()
  const ben = randomUUID()
  await superuser.query("insert into households (id, name) values ($1, 'Ben')", [household])
  await superuser.query("insert into users values ($1, $2, 'Ben', 'ben@example.com', 'x', 'admin')", [ben, household])

  // Unique indexes work across households, which row-level security can't hide.
  await assert.rejects(
    superuser.query("insert into account_keys values ($1, $2, decode($3, 'base64'), $4, $5)", [
      ben,
      household,
      phone.account,
      randomBytes(32),
      randomBytes(16)
    ]),
    /account_keys_account_id_key/
  )
  await assert.rejects(
    superuser.query(
      "insert into devices (id, token_hash, household_id, user_id, name, identity) values ($1, $2, $3, $4, 'x', decode($5, 'base64'))",
      [randomUUID(), randomBytes(32), household, ben, phone.device]
    ),
    /devices_identity_key/
  )
})

test("removing the recording phone keeps the account's keys, so its history stays readable", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  await register(await pairPhone(), newPhone())

  await superuser.query("delete from devices")

  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 1)
})

test("registering counts against the device's upload limit before any work", async (t) => {
  const { pool, superuser, pairPhone, register } = await start(t)
  const token = await pairPhone()
  const { rows } = await superuser.query("select id from devices")
  await assert.rejects(async () => {
    for (;;) await countUpload(pool, rows[0].id)
  })

  assert.equal((await register(token, newPhone())).statusCode, 429)
  // Also a body the schema would refuse: the count comes before it is read.
  assert.equal((await register(token, { card: "x", extra: 1 })).statusCode, 429)
  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 0)
})
