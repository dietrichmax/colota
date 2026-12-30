import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { test, type TestContext } from "node:test"
import { buildApp } from "../src/app.ts"
import { inScope, migrate } from "../src/db/database.ts"
import { countAccountAttempt, countRead, countUpload } from "../src/http/limits.ts"
import { storeStatus } from "../src/devices/devices.ts"
import { MIN_APP, VERSION } from "../src/version.ts"
import { createDatabase } from "./database.ts"
import { loginKey } from "./loginKey.ts"
import { makeBlock, start as startRecording, TODAY, waitingFor } from "./phone.ts"

const anna = { name: "Anna", email: "anna@example.com", password: loginKey("correct horse battery") }
const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }

type Response = { cookies: { name: string; value: string }[] }
const sessionOf = (res: Response) => res.cookies.find((cookie) => cookie.name === "__Host-session")!.value

/** Anna sets up the server and invites Ben into her household. */
async function start(t: TestContext) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool)
  t.after(() => app.close())

  const as = (session: string | undefined, method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
    app.inject({ method, url, payload, cookies: session ? { "__Host-session": session } : undefined })
  const annaSession = sessionOf(await app.inject({ method: "POST", url: "/api/setup", payload: anna }))
  const { token } = (await as(annaSession, "POST", "/api/invites")).json()
  const benSession = sessionOf(
    await app.inject({ method: "POST", url: "/api/invites/accept", payload: { token, ...ben } })
  )
  const code = async (session = annaSession) => {
    const password = session === benSession ? ben.password : anna.password
    return (await as(session, "POST", "/api/pairings", { password })).json()
  }
  const pair = (value: string, name = "Pixel 7") =>
    app.inject({ method: "POST", url: "/v1/pair", payload: { code: value, name } })
  const device = (authorization?: string) =>
    app.inject({ url: "/v1/device", headers: authorization ? { authorization } : {} })
  const remove = (session: string | undefined, id: string, password = anna.password) =>
    app.inject({
      method: "DELETE",
      url: `/api/devices/${id}`,
      payload: { password },
      cookies: session ? { "__Host-session": session } : undefined
    })
  return { ...db, app, as, annaSession, benSession, code, pair, device, remove }
}

test("a phone trades a pairing code for a device token that identifies it", async (t) => {
  const { as, annaSession, code, pair, device } = await start(t)

  const { code: value } = await code()
  const paired = await pair(value)

  assert.equal(paired.statusCode, 201)
  const { id, token } = paired.json()
  assert.ok(token.length >= 43)
  const [listed] = (await as(annaSession, "GET", "/api/devices")).json()
  // Nothing else goes to the browser, above all not the token hash.
  assert.deepEqual(Object.keys(listed).sort(), [
    "createdAt",
    "id",
    "identity",
    "lastDay",
    "lastUsedAt",
    "mailWhenSilent",
    "name",
    "recording",
    "status"
  ])
  assert.deepEqual(
    { ...listed, createdAt: undefined },
    {
      id,
      name: "Pixel 7",
      createdAt: undefined,
      lastUsedAt: null,
      identity: null,
      lastDay: null,
      recording: false,
      mailWhenSilent: false,
      status: null
    }
  )
  assert.deepEqual((await device(`Bearer ${token}`)).json(), {
    id,
    email: anna.email,
    // No account has keys yet, so the phone sets one up instead of restoring.
    account: null,
    server: VERSION,
    // An app older than this asks its user to update.
    minApp: MIN_APP
  })
  assert.notEqual((await as(annaSession, "GET", "/api/devices")).json()[0].lastUsedAt, null)
  // Every code works once.
  assert.equal((await pair(value, "Other phone")).statusCode, 404)
})

test("pairing drops a field it doesn't know, so an app newer than the server still pairs", async (t) => {
  const { app, code } = await start(t)
  const payload = { code: (await code()).code, name: "Pixel 7", model: "later" }

  assert.equal((await app.inject({ method: "POST", url: "/v1/pair", payload })).statusCode, 201)
})

test("a code works for 10 minutes, and a new one replaces the old one", async (t) => {
  const { code, pair, superuser } = await start(t)

  const first = await code()
  const minutes = (Date.parse(first.expiresAt) - Date.now()) / 60_000
  assert.ok(minutes > 9.9 && minutes <= 10, `${minutes} minutes`)
  const second = await code()
  assert.equal((await pair(first.code)).statusCode, 404)

  await superuser.query("update pairings set expires_at = now()")
  assert.equal((await pair(second.code)).statusCode, 404)
  assert.equal((await pair("made-up")).statusCode, 404)
})

test("cancelling ends the open code at once, so a QR code left on screen pairs nothing", async (t) => {
  const { as, annaSession, benSession, code, pair } = await start(t)
  const annas = await code()
  const bens = await code(benSession)

  assert.equal((await as(annaSession, "DELETE", "/api/pairings")).statusCode, 204)

  assert.equal((await pair(annas.code)).statusCode, 404)
  assert.equal((await pair(bens.code, "Ben's phone")).statusCode, 201)
  assert.equal((await as(undefined, "DELETE", "/api/pairings")).statusCode, 401)
})

test("codes created at the same time still leave only one that works", async (t) => {
  const { code, pair, superuser } = await start(t)

  const codes = await Promise.all([code(), code(), code(), code()])
  const results = await Promise.all(codes.map(({ code: value }, i) => pair(value, `phone ${i}`)))

  assert.equal((await superuser.query("select 1 from devices")).rowCount, 1)
  assert.deepEqual(results.map((res) => res.statusCode).sort(), [201, 404, 404, 404])
})

test("each person pairs their own phones and only sees those", async (t) => {
  const { as, annaSession, benSession, code, pair } = await start(t)
  const annaCode = await code()
  const benCode = await code(benSession)

  // Ben's code doesn't replace Anna's.
  assert.equal((await pair(annaCode.code, "Anna's phone")).statusCode, 201)
  assert.equal((await pair(benCode.code, "Ben's phone")).statusCode, 201)

  const names = async (session: string) =>
    (await as(session, "GET", "/api/devices")).json().map((device: { name: string }) => device.name)
  assert.deepEqual(await names(annaSession), ["Anna's phone"])
  assert.deepEqual(await names(benSession), ["Ben's phone"])
})

test("only a valid device token gets in, and a device token is not a login", async (t) => {
  const { app, annaSession, code, pair, device } = await start(t)
  const { token } = (await pair((await code()).code)).json()

  for (const header of [undefined, "Bearer made-up", `Bearer ${token} `, `Bearer  ${token}`, token, `Basic ${token}`]) {
    assert.equal((await device(header)).statusCode, 401, String(header))
  }
  // The scheme ignores case, as in HTTP.
  assert.equal((await device(`bearer ${token}`)).statusCode, 200)
  const withCookie = await app.inject({ url: "/v1/device", cookies: { "__Host-session": annaSession } })
  assert.equal(withCookie.statusCode, 401)
  const meWithToken = await app.inject({ url: "/api/me", headers: { authorization: `Bearer ${token}` } })
  assert.equal(meWithToken.statusCode, 401)
})

test("only logged-in people can create codes and see devices, and a name can't hold control characters or line breaks", async (t) => {
  const { as, code, pair } = await start(t)

  assert.equal((await as(undefined, "POST", "/api/pairings")).statusCode, 401)
  assert.equal((await as(undefined, "GET", "/api/devices")).statusCode, 401)
  const { code: value } = await code()
  assert.equal((await pair(value, "Pixel\u0000")).statusCode, 400)
  // The mail about a new phone carries the name, and mail programs break a line at these two.
  assert.equal((await pair(value, "Pixel\u2028Removed")).statusCode, 400)
  assert.equal((await pair(value, "Pixel\u2029Removed")).statusCode, 400)
  assert.equal((await pair(value, "")).statusCode, 400)
  assert.equal((await pair(value, "Pixel 7")).statusCode, 201)
})

test("two phones with the same code can't both pair", async (t) => {
  const { code, pair, superuser } = await start(t)
  const { code: value } = await code()
  // Holding the code's row makes all three find it before any of them can use it.
  const lock = await superuser.connect()
  await lock.query("begin")
  await lock.query("select 1 from pairings for update")

  const pending = Promise.all(["a", "b", "c"].map((name) => pair(value, name)))
  await new Promise((resolve) => setTimeout(resolve, 300))
  await lock.query("commit")
  lock.release()
  const results = await pending

  assert.deepEqual(results.map((res) => res.statusCode).sort(), [201, 404, 404])
  assert.equal((await superuser.query("select 1 from devices")).rowCount, 1)
})

test("a phone pairing during an email change waits for it and finds the code gone, instead of deadlocking", async (t) => {
  const { code, pair, superuser } = await start(t)
  const { code: value } = await code()
  // An email change's locks in its order: the user row, then the open code.
  const change = await superuser.connect()
  try {
    await change.query("begin")
    await change.query("update users set email = 'anna@mail.example.org' where email = $1", [anna.email])
    const pairing = pair(value)
    await waitingFor(superuser, "%for key share%")
    await change.query("delete from pairings")
    await change.query("commit")
    assert.equal((await pairing).statusCode, 404)
  } finally {
    change.release()
  }
})

test("a device's last use is updated at most once a minute", async (t) => {
  const { code, pair, device, superuser } = await start(t)
  const { token } = (await pair((await code()).code)).json()
  const lastUsed = async () =>
    (await superuser.query("select extract(epoch from now() - last_used_at)::float as ago from devices")).rows[0].ago

  await superuser.query("update devices set last_used_at = now() - interval '30 seconds'")
  await device(`Bearer ${token}`)
  assert.ok((await lastUsed()) >= 30)

  await superuser.query("update devices set last_used_at = now() - interval '2 minutes'")
  await device(`Bearer ${token}`)
  assert.ok((await lastUsed()) < 10)
})

test("codes and device tokens are stored as hashes, and a check only opens its own row", async (t) => {
  const { benSession, code, pair, pool, superuser } = await start(t)
  const { token } = (await pair((await code()).code)).json()
  const bensToken = (await pair((await code(benSession)).code, "Ben's phone")).json().token
  const open = await code()
  const bens = await code(benSession)
  const hash = (value: string) => createHash("sha256").update(value).digest("hex")

  const stored = await superuser.query(
    `select encode(token_hash, 'hex') as hash from devices
     union all select encode(code_hash, 'hex') from pairings`
  )
  assert.deepEqual(stored.rows.map((row) => row.hash).sort(), [token, bensToken, open.code, bens.code].map(hash).sort())

  const seen = await inScope(pool, "device_hash", hash(token), async (client) => ({
    devices: (await client.query("select name from devices")).rows,
    changed: (await client.query("update devices set name = 'x'")).rowCount,
    deleted: (await client.query("delete from devices")).rowCount,
    users: (await client.query("select 1 from users")).rowCount
  }))
  assert.deepEqual(seen, { devices: [{ name: "Pixel 7" }], changed: 0, deleted: 0, users: 0 })
  const pairing = await inScope(pool, "pairing_hash", hash(open.code), async (client) => ({
    pairings: (await client.query("select 1 from pairings")).rowCount,
    changed: (await client.query("update pairings set expires_at = now()")).rowCount,
    deleted: (await client.query("delete from pairings")).rowCount,
    devices: (await client.query("select 1 from devices")).rowCount
  }))
  assert.deepEqual(pairing, { pairings: 1, changed: 0, deleted: 0, devices: 0 })
  assert.equal((await pool.query("select 1 from devices")).rowCount, 0)
  assert.equal((await pool.query("select 1 from pairings")).rowCount, 0)
})

test("wrong codes count for the network login limit", async (t) => {
  const { app, code } = await start(t)
  const pair = (value: string, remoteAddress: string) =>
    app.inject({ method: "POST", url: "/v1/pair", payload: { code: value, name: "Pixel 7" }, remoteAddress })
  const { code: value } = await code()

  for (let i = 0; i < 30; i++) assert.equal((await pair(`guess ${i}`, "203.0.113.5")).statusCode, 404)

  assert.equal((await pair(value, "203.0.113.5")).statusCode, 429)
  assert.equal((await pair(value, "203.0.113.6")).statusCode, 201)
})

test("creating a pairing code asks for the password again, so a stolen session can't add a phone", async (t) => {
  const { as, annaSession, superuser } = await start(t)
  const create = (payload?: object) => as(annaSession, "POST", "/api/pairings", payload)

  assert.equal((await create({})).statusCode, 400)
  assert.equal((await create({ password: ben.password })).statusCode, 403)
  assert.equal((await superuser.query("select 1 from pairings")).rowCount, 0)
  assert.equal((await create({ password: anna.password })).statusCode, 201)
})

test("wrong passwords for a pairing code count like wrong logins", async (t) => {
  const { as, annaSession, app } = await start(t)

  for (let i = 0; i < 10; i++) {
    assert.equal((await as(annaSession, "POST", "/api/pairings", { password: loginKey(`guess ${i}`) })).statusCode, 403)
  }
  const blocked = await as(annaSession, "POST", "/api/pairings", { password: anna.password })
  const login = await app.inject({ method: "POST", url: "/api/login", payload: anna })

  assert.equal(blocked.statusCode, 429)
  // The same pair of account and network, as for a login.
  assert.equal(login.statusCode, 429)
})

test("confirming the right password again and again never locks the owner out", async (t) => {
  const { as, annaSession, app } = await start(t)

  for (let i = 0; i < 11; i++) {
    assert.equal((await as(annaSession, "POST", "/api/pairings", { password: anna.password })).statusCode, 201)
  }

  assert.equal((await app.inject({ method: "POST", url: "/api/login", payload: anna })).statusCode, 204)
})

test("a remembered browser can still get a pairing code while others block the account", async (t) => {
  const { app, pool } = await start(t)
  const login = await app.inject({ method: "POST", url: "/api/login", payload: anna, remoteAddress: "192.0.2.50" })
  const cookie = login.headers["set-cookie"] as string[]
  const jar = cookie.map((line) => line.split(";")[0]).join("; ")
  // The login above counted too, so fill the account from other networks until it is blocked.
  await assert.rejects(async () => {
    for (let host = 0; ; host++) await countAccountAttempt(pool, anna.email, `198.51.100.${host % 250}`)
  })
  const create = (headers: Record<string, string>) =>
    app.inject({ method: "POST", url: "/api/pairings", payload: { password: anna.password }, headers })

  assert.equal((await create({ cookie: jar })).statusCode, 201)
  const session = jar.split("; ").find((pair) => pair.startsWith("__Host-session="))!
  assert.equal((await create({ cookie: session })).statusCode, 429)
})

test("deleting a user also deletes their devices and open codes", async (t) => {
  const { code, pair, superuser } = await start(t)
  await pair((await code()).code)
  await code()

  await superuser.query("delete from users where email = $1", [anna.email])

  assert.equal((await superuser.query("select 1 from devices")).rowCount, 0)
  assert.equal((await superuser.query("select 1 from pairings")).rowCount, 0)
})

test("a removed phone's token stops working at once, and removing asks for the password", async (t) => {
  const { as, annaSession, code, pair, device, remove } = await start(t)
  const { id, token } = (await pair((await code()).code)).json()

  assert.equal((await remove(annaSession, id, loginKey("wrong password"))).statusCode, 403)
  assert.equal((await device(`Bearer ${token}`)).statusCode, 200)
  assert.equal((await remove(annaSession, id)).statusCode, 204)

  assert.equal((await device(`Bearer ${token}`)).statusCode, 401)
  assert.deepEqual((await as(annaSession, "GET", "/api/devices")).json(), [])
  assert.equal((await remove(annaSession, id)).statusCode, 404)
})

test("a person can only remove their own phones", async (t) => {
  const { app, annaSession, benSession, code, pair, device, remove } = await start(t)
  const { id, token } = (await pair((await code()).code)).json()

  assert.equal((await remove(benSession, id, ben.password)).statusCode, 404)
  assert.equal((await remove(undefined, id)).statusCode, 401)
  assert.equal((await remove(annaSession, "not-a-uuid")).statusCode, 400)
  const noPassword = await app.inject({
    method: "DELETE",
    url: `/api/devices/${id}`,
    payload: {},
    cookies: { "__Host-session": annaSession }
  })
  assert.equal(noPassword.statusCode, 400)
  assert.equal((await device(`Bearer ${token}`)).statusCode, 200)
})

test("wrong passwords for removing a phone count like wrong logins", async (t) => {
  const { annaSession, code, pair, remove } = await start(t)
  const { id } = (await pair((await code()).code)).json()

  for (let i = 0; i < 10; i++) assert.equal((await remove(annaSession, id, loginKey(`guess ${i}`))).statusCode, 403)

  assert.equal((await remove(annaSession, id)).statusCode, 429)
})

test("a device asking who it is counts against its read limit, so a token alone can't call the server without limit", async (t) => {
  const { pool, code, pair, device } = await start(t)
  const { id, token } = (await pair((await code()).code)).json()
  await assert.rejects(async () => {
    for (;;) await countRead(pool, id)
  })

  assert.equal((await device(`Bearer ${token}`)).statusCode, 429)
})

test("a phone can remove itself, so a phone that unpairs leaves no working token behind", async (t) => {
  const { app, as, annaSession, code, pair, device } = await start(t)
  const { token } = (await pair((await code()).code)).json()
  const other = (await pair((await code()).code, "Pixel 8")).json()
  const unpair = (bearer: string) =>
    app.inject({ method: "DELETE", url: "/v1/device", headers: { authorization: `Bearer ${bearer}` } })

  assert.equal((await unpair(token)).statusCode, 204)

  assert.equal((await device(`Bearer ${token}`)).statusCode, 401)
  assert.equal((await unpair(token)).statusCode, 401)
  assert.equal((await device(`Bearer ${other.token}`)).statusCode, 200)
  assert.deepEqual(
    (await as(annaSession, "GET", "/api/devices")).json().map(({ name }: { name: string }) => name),
    ["Pixel 8"]
  )
})

test("a phone removing itself counts against its upload limit, so a token alone can't call the server without limit", async (t) => {
  const { app, pool, code, pair, device } = await start(t)
  const { id, token } = (await pair((await code()).code)).json()
  await assert.rejects(async () => {
    for (;;) await countUpload(pool, id)
  })

  const unpair = await app.inject({
    method: "DELETE",
    url: "/v1/device",
    headers: { authorization: `Bearer ${token}` }
  })

  assert.equal(unpair.statusCode, 429)
  assert.equal((await device(`Bearer ${token}`)).statusCode, 200)
})

test("the list marks the recording phone and names its phone ID and newest day, so the browser reads its last point", async (t) => {
  const { app, session, pairPhone, phone, send } = await startRecording(t)
  await pairPhone("Tablet")
  await send([makeBlock(phone, { day: TODAY - 3 }), makeBlock(phone, { day: TODAY - 1 })])

  const listed = await app.inject({ url: "/api/devices", cookies: { "__Host-session": session } })

  // The browser warns that removing the recording phone stops recording, and opens that one day's blocks of this ID.
  type Listed = { name: string; identity: string | null; lastDay: number | null; recording: boolean }
  assert.deepEqual(
    listed.json().map((device: Listed) => [device.name, device.identity, device.lastDay, device.recording]),
    [
      ["Pixel 7", phone.device, TODAY - 1, true],
      ["Tablet", null, null, false]
    ]
  )
})

const putStatus = (app: Awaited<ReturnType<typeof startRecording>>["app"], token: string, payload: object) =>
  app.inject({ method: "PUT", url: "/v1/device/status", headers: { authorization: `Bearer ${token}` }, payload })

test("a phone's newest status replaces the one before, and the browser lists it beside a phone that sent none", async (t) => {
  const { app, session, token, pairPhone } = await startRecording(t)
  await pairPhone("Tablet")
  const [first, second] = [randomBytes(540), randomBytes(540)]

  assert.equal((await putStatus(app, token, { status: first.toString("base64") })).statusCode, 204)
  assert.equal((await putStatus(app, token, { status: second.toString("base64") })).statusCode, 204)

  const listed = (await app.inject({ url: "/api/devices", cookies: { "__Host-session": session } })).json()
  assert.deepEqual(
    listed.map((device: { name: string; status: string | null }) => [device.name, device.status]),
    [
      ["Pixel 7", second.toString("base64")],
      ["Tablet", null]
    ]
  )
})

test("a status of another size or with other fields is refused, so the server stores only the sealed size the spec allows", async (t) => {
  const { app, session, token } = await startRecording(t)
  const refused = [
    { status: randomBytes(539).toString("base64") },
    { status: randomBytes(541).toString("base64") },
    { status: "-".repeat(720) },
    { status: randomBytes(540).toString("base64"), at: 1 },
    {}
  ]
  for (const payload of refused) assert.equal((await putStatus(app, token, payload)).statusCode, 400)
  const [listed] = (await app.inject({ url: "/api/devices", cookies: { "__Host-session": session } })).json()
  assert.equal(listed.status, null)
})

test("a phone storing its status counts against its upload limit, so a token alone can't call the server without limit", async (t) => {
  const { app, pool, superuser, token } = await startRecording(t)
  const { rows } = await superuser.query("select id from devices where name = 'Pixel 7'")
  await assert.rejects(async () => {
    for (;;) await countUpload(pool, rows[0].id)
  })
  assert.equal((await putStatus(app, token, { status: randomBytes(540).toString("base64") })).statusCode, 429)
})

test("a status that arrives after its phone was removed reports the device gone, so the phone doesn't take it as stored", async (t) => {
  const { pool, superuser, remove } = await startRecording(t)
  const { rows } = await superuser.query(
    `select id, household_id as "householdId", user_id as "userId", name from devices where name = 'Pixel 7'`
  )
  assert.equal((await remove()).statusCode, 204)
  assert.equal(await storeStatus(pool, rows[0], randomBytes(540)), false)
})
