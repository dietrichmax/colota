import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { test } from "node:test"
import { countRead, countSessionRead, countUpload } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { newPhone, start } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

/** What a writer sends: IV and tag around 1 KiB of padded plaintext the server can't open. */
const sealed = (plaintext = 1024) => randomBytes(plaintext + 28).toString("base64")

/** Each list's address and the field that carries it (API.md). */
const LISTS = [
  { path: "places", field: "places" },
  { path: "trip-edits", field: "edits" }
]

type List = (typeof LISTS)[number]

function browser(server: Server, list: List, session = server.session) {
  const cookies = { "__Host-session": session }
  return {
    read: () => server.app.inject({ url: `/api/${list.path}`, cookies }),
    write: (version: number, sealedList = sealed()) =>
      server.app.inject({
        method: "PUT",
        url: `/api/${list.path}`,
        cookies,
        payload: { version, [list.field]: sealedList }
      })
  }
}

function phone(server: Server, list: List, token = server.token) {
  const headers = { authorization: `Bearer ${token}` }
  return {
    read: () => server.app.inject({ url: `/v1/${list.path}`, headers }),
    write: (version: number, sealedList = sealed()) =>
      server.app.inject({
        method: "PUT",
        url: `/v1/${list.path}`,
        headers,
        payload: { version, [list.field]: sealedList }
      })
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

for (const list of LISTS) {
  test(`every phone of the user reads the ${list.path} list, and the browser and the recording phone replace it`, async (t) => {
    const server = await start(t)
    const fromBrowser = sealed()
    const fromPhone = sealed(2048)

    assert.deepEqual((await browser(server, list).read()).json(), { version: 0, [list.field]: null })
    assert.deepEqual((await browser(server, list).write(0, fromBrowser)).json(), { version: 1 })
    const second = await server.pairPhone("Pixel 9")
    assert.deepEqual((await phone(server, list, second).read()).json(), { version: 1, [list.field]: fromBrowser })
    // A paired phone without the seed could only store a list that nobody opens again.
    assert.equal((await phone(server, list, second).write(1)).statusCode, 403)
    assert.deepEqual((await phone(server, list).write(1, fromPhone)).json(), { version: 2 })
    assert.deepEqual((await browser(server, list).read()).json(), { version: 2, [list.field]: fromPhone })
  })

  test(`a phone that names the ${list.path} list it read by its SHA-256 gets 304 until the list changes`, async (t) => {
    const server = await start(t)
    const read = (tag?: string) =>
      server.app.inject({
        url: `/v1/${list.path}`,
        headers: { authorization: `Bearer ${server.token}`, ...(tag && { "if-none-match": tag }) }
      })
    const tagOf = (sealedList: string) =>
      `"${createHash("sha256").update(Buffer.from(sealedList, "base64")).digest("base64")}"`

    assert.equal((await read()).headers.etag, undefined)
    const first = sealed()
    await browser(server, list).write(0, first)
    assert.equal((await read()).headers.etag, tagOf(first))
    const unchanged = await read(tagOf(first))
    assert.equal(unchanged.statusCode, 304)
    assert.equal(unchanged.body, "")

    // The tag names the bytes, so a list stored since goes out whole.
    const second = sealed()
    await browser(server, list).write(1, second)
    const changed = await read(tagOf(first))
    assert.deepEqual(changed.json(), { version: 2, [list.field]: second })
    assert.equal(changed.headers.etag, tagOf(second))
  })

  test(`a write based on a ${list.path} list someone replaced meanwhile gets 409 and keeps the newer one`, async (t) => {
    const server = await start(t)
    const first = sealed()
    await browser(server, list).write(0, first)

    // The phone read version 1 before the browser's second write; storing its list would drop the browser's change.
    const newer = sealed()
    assert.equal((await browser(server, list).write(1, newer)).statusCode, 200)
    assert.equal((await phone(server, list).write(1)).statusCode, 409)
    assert.equal((await phone(server, list).write(0)).statusCode, 409)
    assert.deepEqual((await browser(server, list).read()).json(), { version: 2, [list.field]: newer })

    // Two writers on the same version at once: exactly one gets through.
    const results = await Promise.all([browser(server, list).write(2), phone(server, list).write(2)])
    assert.deepEqual(results.map((result) => result.statusCode).toSorted(), [200, 409])
    assert.equal((await browser(server, list).read()).json().version, 3)
  })

  test(`only a ${list.path} list padded as FORMATS.md says, in canonical base64, is stored`, async (t) => {
    const server = await start(t)
    for (const sealedList of [
      randomBytes(28 + 1000).toString("base64"),
      randomBytes(28 + 1536).toString("base64"),
      randomBytes(28 + 512).toString("base64"),
      randomBytes(28 + 512 * 1024).toString("base64"),
      // 1052 bytes end in two bytes, whose last base64 character carries two bits that must be zero.
      sealed().replace(/.=$/, "B=")
    ]) {
      assert.equal((await browser(server, list).write(0, sealedList)).statusCode, 400)
    }
    const unknown = await server.app.inject({
      method: "PUT",
      url: `/v1/${list.path}`,
      headers: { authorization: `Bearer ${server.token}` },
      payload: { version: 0, [list.field]: sealed(), note: "a newer app's field" }
    })
    assert.equal(unknown.statusCode, 400)
    assert.equal((await browser(server, list).write(0, sealed(256 * 1024))).statusCode, 200)
  })

  test(`each user has a ${list.path} list of their own, and an account without keys has none`, async (t) => {
    const server = await start(t)
    const annas = sealed()
    await browser(server, list).write(0, annas)
    const session = await inviteBen(server)
    const ben = browser(server, list, session)

    assert.equal((await ben.read()).statusCode, 404)
    assert.equal((await ben.write(0)).statusCode, 404)

    await pairBen(server, session)
    assert.deepEqual((await ben.read()).json(), { version: 0, [list.field]: null })
    // Anna's list is at version 1 too, but Ben has none yet to replace.
    assert.equal((await ben.write(1)).statusCode, 409)
    const bens = sealed()
    assert.deepEqual((await ben.write(0, bens)).json(), { version: 1 })
    assert.deepEqual((await ben.read()).json(), { version: 1, [list.field]: bens })
    assert.deepEqual((await browser(server, list).read()).json(), { version: 1, [list.field]: annas })
  })

  test(`each ${list.path} route counts against its own limit`, async (t) => {
    const server = await start(t)
    const { rows: users } = await server.superuser.query("select id from users")
    const { rows: devices } = await server.superuser.query("select id from devices")
    const exhaust = (count: () => Promise<unknown>) =>
      assert.rejects(async () => {
        for (;;) await count()
      })

    await exhaust(() => countSessionRead(server.pool, users[0].id))
    assert.equal((await browser(server, list).read()).statusCode, 429)
    assert.equal((await browser(server, list).write(0)).statusCode, 429)
    assert.equal((await phone(server, list).read()).statusCode, 200)

    await exhaust(() => countRead(server.pool, devices[0].id))
    assert.equal((await phone(server, list).read()).statusCode, 429)
    assert.equal((await phone(server, list).write(0)).statusCode, 200)

    await exhaust(() => countUpload(server.pool, devices[0].id))
    assert.equal((await phone(server, list).write(1)).statusCode, 429)
  })
}

const PHOTO_LISTS = [
  { path: "photos", field: "photos", about: "the photos list, which holds the Immich API key" },
  { path: "photo-choices", field: "choices", about: "the photo choices, since the phone shows no photos" }
]

for (const list of PHOTO_LISTS) {
  test(`only the browser reads and replaces ${list.about}`, async (t) => {
    const server = await start(t)
    const first = sealed()

    assert.deepEqual((await browser(server, list).write(0, first)).json(), { version: 1 })
    assert.equal((await browser(server, list).write(0)).statusCode, 409)
    assert.deepEqual((await browser(server, list).read()).json(), { version: 1, [list.field]: first })
    const phoneRoute = { url: `/v1/${list.path}`, cookies: { "__Host-session": server.session } }
    assert.equal((await server.app.inject(phoneRoute)).statusCode, 404)
    assert.equal((await server.app.inject({ ...phoneRoute, method: "PUT" })).statusCode, 404)

    const session = await inviteBen(server)
    await pairBen(server, session)
    assert.deepEqual((await browser(server, list, session).read()).json(), { version: 0, [list.field]: null })
  })
}

test("the places and the trip edits are lists of their own", async (t) => {
  const server = await start(t)
  const [places, edits] = LISTS
  const placeList = sealed()
  await browser(server, places).write(0, placeList)

  assert.deepEqual((await browser(server, edits).read()).json(), { version: 0, edits: null })
  assert.equal((await browser(server, edits).write(1)).statusCode, 409)
  const editList = sealed(2048)
  assert.deepEqual((await phone(server, edits).write(0, editList)).json(), { version: 1 })
  assert.deepEqual((await phone(server, places).read()).json(), { version: 1, places: placeList })
  assert.deepEqual((await browser(server, edits).read()).json(), { version: 1, edits: editList })
})
