import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { test } from "node:test"
import type { Pool } from "pg"
import { inHousehold } from "../src/db/database.ts"
import { mailSilentPhones } from "../src/silentPhones.ts"
import { loginKey } from "./loginKey.ts"
import { anna, hashOf, makeBlock, makeLiveBlock, nextPhone, start, TODAY } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const as = (token: string) => ({ authorization: `Bearer ${token}` })
const base64 = (bytes: Buffer) => bytes.toString("base64")

const post = (server: Server, url: string, payload: object, token = server.token) =>
  server.app.inject({ method: "POST", url, headers: as(token), payload })

/** Every value of every table as bytes, by table, and the columns that hold no value in any row. */
async function everythingStored(superuser: Pool) {
  const { rows: tables } = await superuser.query<{ name: string }>(
    "select tablename as name from pg_tables where schemaname = 'public' order by 1"
  )
  const asBytes = (value: unknown) =>
    Buffer.isBuffer(value)
      ? value
      : Buffer.from(
          value instanceof Date
            ? value.toISOString()
            : typeof value === "object"
              ? JSON.stringify(value)
              : String(value)
        )
  const stored = new Map<string, Buffer>()
  const unset: string[] = []
  for (const { name } of tables) {
    const { rows, fields } = await superuser.query(`select * from "${name}"`)
    const empty = fields.filter((field) => rows.every((row) => row[field.name] === null))
    unset.push(...empty.map((field) => `${name}.${field.name}`))
    stored.set(name, Buffer.concat(rows.flatMap((row) => Object.values(row).map(asBytes))))
  }
  return { stored, unset }
}

test("the server stores no password, token or code in any column and shows no row to another household", async (t) => {
  const server = await start(t)
  const { phone } = server
  const asAnna = (url: string, payload?: object) =>
    server.app.inject({ method: "POST", url, payload, cookies: { "__Host-session": server.session } })
  const days = [TODAY - 2, TODAY - 1, TODAY]

  const blocks = days.map((day) => makeBlock(phone, { day }))
  assert.deepEqual(await server.results(blocks), ["stored", "stored", "stored"])
  const deleted = await post(server, "/v1/deletions", { from: days[0], to: days[0] })
  assert.equal(deleted.statusCode, 200)

  const wrapped = await server.app.inject({
    method: "PUT",
    url: "/v1/account/wrapped-key",
    headers: as(server.token),
    payload: { password: anna.password, wrappedKey: base64(randomBytes(60)) }
  })
  assert.equal(wrapped.statusCode, 204)
  const unlocked = await server.app.inject({
    method: "POST",
    url: "/api/account/wrapped-key",
    cookies: { "__Host-session": server.session },
    payload: { password: anna.password }
  })
  assert.equal(unlocked.statusCode, 200)
  const kept = await server.app.inject({
    method: "PUT",
    url: "/api/session/kept-key",
    cookies: { "__Host-session": server.session },
    payload: { keptKey: base64(randomBytes(60)) }
  })
  assert.equal(kept.statusCode, 204)
  assert.equal((await asAnna("/api/trash", { from: "2020-01-01", to: "2020-01-02", points: 3 })).statusCode, 201)
  const places = await server.app.inject({
    method: "PUT",
    url: "/api/places",
    cookies: { "__Host-session": server.session },
    payload: { version: 0, places: base64(randomBytes(1052)) }
  })
  assert.equal(places.statusCode, 200)

  const next = nextPhone(phone)
  const nextToken = await server.pairPhone("New phone")
  const switched = await post(server, "/v1/account/switch", { password: anna.password, device: next.device }, nextToken)
  assert.equal(switched.statusCode, 201)
  const fetched = await post(server, "/v1/account/wrapped-key", { password: anna.password }, nextToken)
  assert.equal(fetched.statusCode, 200)
  assert.deepEqual(await server.results([makeBlock(next, { day: TODAY, first: 2 })], nextToken), ["stored"])

  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("staple battery horse correct") }
  // A User-Agent like no browser's, so a stored copy of it can't be mistaken for the label.
  const userAgent = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0 leak-check"
  const accepted = await server.app.inject({
    method: "POST",
    url: "/api/invites/accept",
    headers: { "user-agent": userAgent },
    payload: { token: (await asAnna("/api/invites")).json().token, ...ben }
  })
  assert.equal(accepted.statusCode, 204)
  const users = await server.app.inject({ url: "/api/users", cookies: { "__Host-session": server.session } })
  const bensId = users.json().find((user: { email: string }) => user.email === ben.email).id
  const usedReset = (await asAnna(`/api/users/${bensId}/password-reset`, { password: anna.password })).json()
  const bensNewPassword = loginKey("horse staple correct battery")
  const reset = await server.app.inject({
    method: "POST",
    url: "/api/password-reset",
    headers: { "user-agent": userAgent },
    payload: { token: usedReset.token, password: bensNewPassword }
  })
  assert.equal(reset.statusCode, 204)
  // Open links and codes, so their tables hold data too.
  const invite = (await asAnna("/api/invites")).json()
  const pairing = (await asAnna("/api/pairings", { password: anna.password })).json()
  const openReset = (await asAnna(`/api/users/${bensId}/password-reset`, { password: anna.password })).json()
  const unlock = (await asAnna("/api/unlock-request", {})).json()
  const answered = await post(
    server,
    `/v1/unlock-requests/${unlock.id}`,
    { sealed: base64(randomBytes(60)) },
    nextToken
  )
  assert.equal(answered.statusCode, 204)
  const started = await asAnna("/api/imports", { password: anna.password })
  const imported = { ...phone, device: started.json().id }
  const importBlock = makeBlock(imported, { day: TODAY - 1, kind: "day" })
  const importToken = started.json().token
  const importBatch = await asAnna("/api/imports/batches", { token: importToken, blocks: [base64(importBlock)] })
  assert.equal(importBatch.json().blocks[0].result, "stored")
  const live = await post(server, "/v1/live-links", { hours: 1 }, nextToken)
  assert.equal(live.statusCode, 201)
  const liveBlocks = { blocks: [base64(makeLiveBlock(live.json().id))] }
  const fed = await post(server, `/v1/live-links/${live.json().id}/blocks`, liveBlocks, nextToken)
  assert.equal(fed.json().blocks[0].result, "stored")
  const status = await server.app.inject({
    method: "PUT",
    url: "/v1/device/status",
    headers: as(nextToken),
    payload: { status: base64(randomBytes(540)) }
  })
  assert.equal(status.statusCode, 204)
  // A phone silent for a day that asked for the mail, so the silence columns hold data too.
  const { rows: phones } = await server.superuser.query("select id from devices where name = 'New phone'")
  const silent = await server.app.inject({
    method: "PATCH",
    url: `/api/devices/${phones[0].id}`,
    cookies: { "__Host-session": server.session },
    payload: { mailWhenSilent: true }
  })
  assert.equal(silent.statusCode, 204)
  await server.superuser.query("update devices set last_used_at = now() - interval '25 hours' where id = $1", [
    phones[0].id
  ])
  await mailSilentPhones(server.pool, { send: async () => {}, verify: async () => {} }, undefined)

  const { stored, unset } = await everythingStored(server.superuser)
  assert.deepEqual(unset, [], "every column holds a value, so the search covers all of them")
  // What is meant to be there is found, as text and as bytes, so the search can find a leak.
  assert.ok(stored.get("account_keys")!.includes(Buffer.from(phone.account, "base64")))
  assert.ok(stored.get("sessions")!.includes(hashOf(Buffer.from(server.session))))

  // Tokens are 32 random bytes as base64url, so a missing hash would store them as text, as bytes or as their hex.
  const tokenForms = (token: string) => {
    const bytes = Buffer.from(token, "base64url")
    return [Buffer.from(token), bytes, Buffer.from(bytes.toString("hex"))]
  }
  const bensSession = reset.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  const bensBrowser = reset.cookies.find((cookie) => cookie.name.startsWith("__Host-browser-"))!.value
  const secrets = new Map<string, Buffer[]>([
    ["login key", [Buffer.from(anna.password), Buffer.from(anna.password, "base64")]],
    ["invited person's login key", [Buffer.from(ben.password), Buffer.from(ben.password, "base64")]],
    ["device token", tokenForms(server.token)],
    ["new device token", tokenForms(nextToken)],
    ["invited person's new login key", [Buffer.from(bensNewPassword), Buffer.from(bensNewPassword, "base64")]],
    ["invite token", tokenForms(invite.token)],
    ["used reset token", tokenForms(usedReset.token)],
    ["open reset token", tokenForms(openReset.token)],
    ["pairing code", tokenForms(pairing.code)],
    ["import token", tokenForms(importToken)],
    ["session cookie", tokenForms(server.session)],
    ["browser cookie", tokenForms(server.browser)],
    ["invited person's session cookie after the reset", tokenForms(bensSession)],
    ["invited person's browser cookie after the reset", tokenForms(bensBrowser)],
    ["User-Agent", [Buffer.from(userAgent), Buffer.from("Gecko")]]
  ])
  for (const [name, forms] of secrets) {
    for (const form of forms) {
      for (const [table, bytes] of stored) assert.ok(!bytes.includes(form), `${table} holds the ${name}`)
    }
  }

  // Only one household can be created through the API, so this asks the database directly.
  const { rows: scoped } = await server.superuser.query<{ name: string }>(
    "select polrelid::regclass::text as name from pg_policy where polname = 'household' order by 1"
  )
  for (const { name } of scoped) {
    const seen = await inHousehold(server.pool, randomUUID(), (client) => client.query(`select 1 from ${name}`))
    assert.equal(seen.rowCount, 0, `another household sees ${name}`)
    const gone = await inHousehold(server.pool, randomUUID(), (client) => client.query(`delete from ${name}`))
    assert.equal(gone.rowCount, 0, `another household deletes from ${name}`)
    assert.equal((await server.pool.query(`select 1 from ${name}`)).rowCount, 0, `no household sees ${name}`)
  }
})
