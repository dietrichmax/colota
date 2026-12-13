import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test } from "node:test"
import { countRead, countSessionRead, countUpload } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { newPhone, start } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

/** What a writer sends: IV and tag around 1 KiB of padded plaintext the server can't open. */
const sealed = (plaintext = 1024) => randomBytes(plaintext + 28).toString("base64")

function browser(server: Server, session = server.session) {
  const cookies = { "__Host-session": session }
  return {
    read: () => server.app.inject({ url: "/api/places", cookies }),
    write: (version: number, places = sealed()) =>
      server.app.inject({ method: "PUT", url: "/api/places", cookies, payload: { version, places } })
  }
}

function phone(server: Server, token = server.token) {
  const headers = { authorization: `Bearer ${token}` }
  return {
    read: () => server.app.inject({ url: "/v1/places", headers }),
    write: (version: number, places = sealed()) =>
      server.app.inject({ method: "PUT", url: "/v1/places", headers, payload: { version, places } })
  }
}

async function inviteBen(server: Server) {
  const link = await server.app.inject({
    method: "POST",
    url: "/api/invites",
    cookies: { "__Host-session": server.session }
  })
  const accepted = await server.app.inject({
    method: "POST",
    url: "/api/invites/accept",
    payload: { token: link.json().token, name: "Ben", email: "ben@example.com", password: loginKey("ben's long pw") }
  })
  return accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value
}

/** Ben pairs a phone of his own, which registers his account's keys. */
async function pairBen(server: Server, session: string) {
  const { code } = (
    await server.app.inject({
      method: "POST",
      url: "/api/pairings",
      cookies: { "__Host-session": session },
      payload: { password: loginKey("ben's long pw") }
    })
  ).json()
  const { token } = (
    await server.app.inject({ method: "POST", url: "/v1/pair", payload: { code, name: "Ben" } })
  ).json()
  await server.app.inject({
    method: "POST",
    url: "/v1/account",
    headers: { authorization: `Bearer ${token}` },
    payload: newPhone()
  })
}

test("every phone of the user reads the list, and the browser and the recording phone replace it", async (t) => {
  const server = await start(t)
  const fromBrowser = sealed()
  const fromPhone = sealed(2048)

  assert.deepEqual((await browser(server).read()).json(), { version: 0, places: null })
  assert.deepEqual((await browser(server).write(0, fromBrowser)).json(), { version: 1 })
  const second = await server.pairPhone("Pixel 9")
  assert.deepEqual((await phone(server, second).read()).json(), { version: 1, places: fromBrowser })
  // A paired phone without the seed could only store a list that nobody opens again.
  assert.equal((await phone(server, second).write(1)).statusCode, 403)
  assert.deepEqual((await phone(server).write(1, fromPhone)).json(), { version: 2 })
  assert.deepEqual((await browser(server).read()).json(), { version: 2, places: fromPhone })
})

test("a write based on a list someone replaced meanwhile gets 409 and keeps the newer list", async (t) => {
  const server = await start(t)
  const first = sealed()
  await browser(server).write(0, first)

  // The phone read version 1 before the browser's second write; storing its list would drop the browser's change.
  const newer = sealed()
  assert.equal((await browser(server).write(1, newer)).statusCode, 200)
  assert.equal((await phone(server).write(1)).statusCode, 409)
  assert.equal((await phone(server).write(0)).statusCode, 409)
  assert.deepEqual((await browser(server).read()).json(), { version: 2, places: newer })

  // Two writers on the same version at once: exactly one gets through.
  const results = await Promise.all([browser(server).write(2), phone(server).write(2)])
  assert.deepEqual(results.map((result) => result.statusCode).toSorted(), [200, 409])
  assert.equal((await browser(server).read()).json().version, 3)
})

test("only a list padded as FORMATS.md says, in canonical base64, is stored", async (t) => {
  const server = await start(t)
  for (const places of [
    randomBytes(28 + 1000).toString("base64"),
    randomBytes(28 + 1536).toString("base64"),
    randomBytes(28 + 512).toString("base64"),
    randomBytes(28 + 512 * 1024).toString("base64"),
    // 1052 bytes end in two bytes, whose last base64 character carries two bits that must be zero.
    sealed().replace(/.=$/, "B=")
  ]) {
    assert.equal((await browser(server).write(0, places)).statusCode, 400)
  }
  const unknown = await server.app.inject({
    method: "PUT",
    url: "/v1/places",
    headers: { authorization: `Bearer ${server.token}` },
    payload: { version: 0, places: sealed(), note: "a newer app's field" }
  })
  assert.equal(unknown.statusCode, 400)
  assert.equal((await browser(server).write(0, sealed(256 * 1024))).statusCode, 200)
})

test("each user has a list of their own, and an account without keys has none", async (t) => {
  const server = await start(t)
  const annas = sealed()
  await browser(server).write(0, annas)
  const session = await inviteBen(server)
  const ben = browser(server, session)

  assert.equal((await ben.read()).statusCode, 404)
  assert.equal((await ben.write(0)).statusCode, 404)

  await pairBen(server, session)
  assert.deepEqual((await ben.read()).json(), { version: 0, places: null })
  // Anna's list is at version 1 too, but Ben has none yet to replace.
  assert.equal((await ben.write(1)).statusCode, 409)
  const bens = sealed()
  assert.deepEqual((await ben.write(0, bens)).json(), { version: 1 })
  assert.deepEqual((await ben.read()).json(), { version: 1, places: bens })
  assert.deepEqual((await browser(server).read()).json(), { version: 1, places: annas })
})

test("each places route counts against its own limit", async (t) => {
  const server = await start(t)
  const { rows: users } = await server.superuser.query("select id from users")
  const { rows: devices } = await server.superuser.query("select id from devices")
  const exhaust = (count: () => Promise<unknown>) =>
    assert.rejects(async () => {
      for (;;) await count()
    })

  await exhaust(() => countSessionRead(server.pool, users[0].id))
  assert.equal((await browser(server).read()).statusCode, 429)
  assert.equal((await browser(server).write(0)).statusCode, 429)
  assert.equal((await phone(server).read()).statusCode, 200)

  await exhaust(() => countRead(server.pool, devices[0].id))
  assert.equal((await phone(server).read()).statusCode, 429)
  assert.equal((await phone(server).write(0)).statusCode, 200)

  await exhaust(() => countUpload(server.pool, devices[0].id))
  assert.equal((await phone(server).write(1)).statusCode, 429)
})
