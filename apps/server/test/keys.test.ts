import assert from "node:assert/strict"
import { generateKeyPairSync, type KeyObject, randomBytes, randomUUID, sign } from "node:crypto"
import { test, type TestContext } from "node:test"
import { buildApp } from "../src/app.ts"
import { inHousehold, migrate } from "../src/database.ts"
import { frame, readCard, registerAccount } from "../src/keys.ts"
import { countUpload } from "../src/limits.ts"
import { createDatabase } from "./database.ts"

const anna = { name: "Anna", email: "anna@example.com", password: "correct horse battery" }

const keyPair = (type: "ed25519" | "x25519") => {
  const { publicKey, privateKey } = generateKeyPairSync(type as "ed25519")
  return { privateKey, raw: Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url") }
}

/** What a phone makes during setup: its own keys and the account's, from the recovery key. */
function newPhone() {
  const root = keyPair("ed25519")
  const card = {
    v: 1,
    account: randomBytes(16).toString("base64"),
    device: randomBytes(16).toString("base64"),
    generation: 1,
    root: root.raw.toString("base64"),
    recovery: keyPair("x25519").raw.toString("base64"),
    kem: keyPair("x25519").raw.toString("base64"),
    sign: keyPair("ed25519").raw.toString("base64"),
    signer: "root"
  }
  return { root, card }
}

/** Signs `json` exactly as given, so tests can send forms other than the one a phone writes. */
function signText(json: string, key: KeyObject, label = "colota/phone/v1"): string {
  const body = frame([Buffer.from(json)])
  return frame([body, sign(null, frame([Buffer.from(label), body]), key)]).toString("base64")
}
const signCard = (card: object, key: KeyObject, label?: string) => signText(JSON.stringify(card), key, label)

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

test("the first phone registers the account's keys and its own identity", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const token = await pairPhone()
  const { root, card } = newPhone()
  const signed = signCard(card, root.privateKey)

  const first = await register(token, { card: signed })
  const again = await register(token, { card: signed })

  assert.equal(first.statusCode, 201)
  assert.equal(first.body, "")
  // Sending the same card again is safe, for a phone that lost the first answer.
  assert.equal(again.statusCode, 200)
  const { rows } = await superuser.query("select encode(account_id, 'base64') as account, generation from account_keys")
  assert.deepEqual(rows, [{ account: card.account, generation: 1 }])
  const cards = await superuser.query("select generation, card from cards")
  assert.deepEqual(
    cards.rows.map((row) => ({ generation: row.generation, card: row.card.toString("base64") })),
    [{ generation: 1, card: signed }]
  )
  const devices = await superuser.query("select encode(identity, 'base64') as identity from devices")
  assert.deepEqual(devices.rows, [{ identity: card.device }])
})

test("a phone that sends its card again while the first request still runs is told it is registered", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const token = await pairPhone()
  const { root, card } = newPhone()
  const signed = signCard(card, root.privateKey)
  // Holding the account's row back makes both requests arrive before either one is stored.
  const lock = await superuser.connect()
  await lock.query("begin")
  await lock.query("lock table account_keys in share row exclusive mode")

  const pending = Promise.all([register(token, { card: signed }), register(token, { card: signed })])
  await new Promise((resolve) => setTimeout(resolve, 300))
  await lock.query("commit")
  lock.release()
  const results = await pending

  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 201])
})

test("a card counts only if the account's root key signed exactly this card", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const token = await pairPhone()
  const { root, card } = newPhone()
  const status = async (signed: string) => (await register(token, { card: signed })).statusCode
  const changed = Buffer.from(signCard(card, root.privateKey), "base64")
  changed[changed.length - 1] ^= 1

  assert.equal(await status(signCard(card, keyPair("ed25519").privateKey)), 400)
  assert.equal(await status(signCard(card, root.privateKey, "colota/block/v1")), 400)
  assert.equal(await status(changed.toString("base64")), 400)
  // A handover and later generations come with the phone switch, not here.
  assert.equal(await status(signCard({ ...card, signer: randomBytes(32).toString("base64") }, root.privateKey)), 400)
  assert.equal(await status(signCard({ ...card, generation: 2 }, root.privateKey)), 400)
  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 0)
})

test("a card is only accepted in the one exact form, so no two parsers can read it differently", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const token = await pairPhone()
  const { root, card } = newPhone()
  const text = JSON.stringify(card)
  const status = async (json: string) => (await register(token, { card: signText(json, root.privateKey) })).statusCode
  const { sign: _, ...withoutSign } = card

  assert.equal(await status(JSON.stringify(card, null, 1)), 400)
  assert.equal(await status(JSON.stringify(Object.fromEntries(Object.entries(card).reverse()))), 400)
  // Some parsers keep the first of two equal keys, JavaScript keeps the last.
  assert.equal(
    await status(text.replace('"root":', `"root":"${keyPair("ed25519").raw.toString("base64")}","root":`)),
    400
  )
  assert.equal(await status(text.replace('"generation":1', '"generation":1.0')), 400)
  assert.equal(await status(text.replace('"generation":1', '"generation":1e0')), 400)
  assert.equal(await status(text.replace('"v":1', '"\\u0076":1')), 400)
  assert.equal(await status(JSON.stringify(withoutSign)), 400)
  assert.equal(await status(JSON.stringify({ ...card, extra: 1 })), 400)
  assert.equal(await status(text), 201)
  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 1)
})

test("every field of a card must hold exactly what it should", () => {
  const { root, card } = newPhone()
  const read = (changes: object) => readCard(Buffer.from(signCard({ ...card, ...changes }, root.privateKey), "base64"))

  assert.ok(read({}))
  for (const changes of [
    { v: 2 },
    { generation: "1" },
    { kem: randomBytes(31).toString("base64") },
    { sign: randomBytes(33).toString("base64") },
    { device: randomBytes(15).toString("base64") },
    // Two equal keys would leave the phone unable to send two key copies.
    { recovery: card.kem },
    // The same 16 bytes as AAAAAAAAAAAAAAAAAAAAAA==, written another way.
    { account: "AAAAAAAAAAAAAAAAAAAAAB==" }
  ]) {
    assert.equal(read(changes), undefined, JSON.stringify(changes))
  }
  assert.equal(readCard(Buffer.from("not framed")), undefined)
})

test("unknown request fields are refused, not dropped, and only a paired device can register", async (t) => {
  const { app, pairPhone, register } = await start(t)
  const token = await pairPhone()
  const { root, card } = newPhone()
  const signed = signCard(card, root.privateKey)

  assert.equal((await register(token, { card: signed, keyCopies: [] })).statusCode, 400)
  assert.equal((await register(token, { card: "%%%" })).statusCode, 400)
  assert.equal((await app.inject({ method: "POST", url: "/v1/account", payload: { card: signed } })).statusCode, 401)
  assert.equal((await register(token, { card: signed })).statusCode, 201)
})

test("an account's keys can't be replaced, and a second phone can't take over", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const first = await pairPhone()
  const second = await pairPhone("Tablet")
  const original = newPhone()
  await register(first, { card: signCard(original.card, original.root.privateKey) })
  const other = newPhone()

  assert.equal((await register(first, { card: signCard(other.card, other.root.privateKey) })).statusCode, 409)
  assert.equal((await register(second, { card: signCard(other.card, other.root.privateKey) })).statusCode, 409)
  // Not even with the account's own card: it names the first phone.
  assert.equal((await register(second, { card: signCard(original.card, original.root.privateKey) })).statusCode, 409)
  assert.equal((await superuser.query("select 1 from cards")).rowCount, 1)
  assert.equal((await superuser.query("select 1 from devices where identity is not null")).rowCount, 1)
})

test("two phones registering at the same time leave one account", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const tokens = [await pairPhone(), await pairPhone("Tablet")]

  const results = await Promise.all(
    tokens.map((token) => {
      const { root, card } = newPhone()
      return register(token, { card: signCard(card, root.privateKey) })
    })
  )

  assert.deepEqual(results.map((res) => res.statusCode).sort(), [201, 409])
  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 1)
  assert.equal((await superuser.query("select 1 from cards")).rowCount, 1)
  assert.equal((await superuser.query("select 1 from devices where identity is not null")).rowCount, 1)
})

test("a device removed while it registers leaves no keys behind", async (t) => {
  const { pairPhone, pool, superuser } = await start(t)
  await pairPhone()
  const { rows } = await superuser.query(
    `select id, household_id as "householdId", user_id as "userId", name from devices`
  )
  await superuser.query("delete from devices")
  const { root, card } = newPhone()
  const bytes = Buffer.from(signCard(card, root.privateKey), "base64")

  await assert.rejects(registerAccount(pool, rows[0], bytes, readCard(bytes)!), { statusCode: 401 })

  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 0)
  assert.equal((await superuser.query("select 1 from cards")).rowCount, 0)
})

test("account and device IDs chosen by phones are unique on the whole server", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const { root, card } = newPhone()
  await register(await pairPhone(), { card: signCard(card, root.privateKey) })
  const household = randomUUID()
  const ben = randomUUID()
  await superuser.query("insert into households (id, name) values ($1, 'Ben')", [household])
  await superuser.query("insert into users values ($1, $2, 'Ben', 'ben@example.com', 'x', 'admin')", [ben, household])

  // Unique indexes work across households, which row-level security can't hide.
  await assert.rejects(
    superuser.query("insert into account_keys values ($1, $2, decode($3, 'base64'), 1)", [
      ben,
      household,
      card.account
    ]),
    /account_keys_account_id_key/
  )
  await assert.rejects(
    superuser.query(
      "insert into devices (id, token_hash, household_id, user_id, name, identity) values ($1, $2, $3, $4, 'x', decode($5, 'base64'))",
      [randomUUID(), randomBytes(32), household, ben, card.device]
    ),
    /devices_identity_key/
  )
})

test("removing a device keeps its card, so history it signed stays readable", async (t) => {
  const { pairPhone, register, superuser } = await start(t)
  const { root, card } = newPhone()
  await register(await pairPhone(), { card: signCard(card, root.privateKey) })

  await superuser.query("delete from devices")

  assert.equal((await superuser.query("select 1 from cards")).rowCount, 1)
  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 1)
})

test("account keys and cards are only visible inside their own household", async (t) => {
  const { pairPhone, register, pool } = await start(t)
  const { root, card } = newPhone()
  await register(await pairPhone(), { card: signCard(card, root.privateKey) })

  const outside = [await pool.query("select 1 from account_keys"), await pool.query("select 1 from cards")]
  const other = await inHousehold(pool, randomUUID(), async (client) => [
    await client.query("select 1 from account_keys"),
    await client.query("update cards set card = '\\x00'")
  ])

  assert.deepEqual(
    [...outside, ...other].map((result) => result.rowCount),
    [0, 0, 0, 0]
  )
})

test("registering counts against the device's upload limit before any work", async (t) => {
  const { pool, superuser, pairPhone, register } = await start(t)
  const token = await pairPhone()
  const { root, card } = newPhone()
  const { rows } = await superuser.query("select id from devices")
  await assert.rejects(async () => {
    for (;;) await countUpload(pool, rows[0].id)
  })

  assert.equal((await register(token, { card: signCard(card, root.privateKey) })).statusCode, 429)
  // Also a body the schema would refuse: the count comes before it is read.
  assert.equal((await register(token, { card: "x", extra: 1 })).statusCode, 429)
  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 0)
})
