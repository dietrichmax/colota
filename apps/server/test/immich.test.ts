import assert from "node:assert/strict"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { type TestContext, test } from "node:test"
import { countPhotoRead, countSessionRead } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { start } from "./phone.ts"

const KEY = "immich-key-of-anna"
const ANNA = "0b8d2f5e-6a41-4c0e-9d35-1f7a2b3c4d5e"
const PARTNER = "7c1e9a30-2b54-4f68-8a0d-e6f5d4c3b2a1"
const PHOTO = "2aa45787-dc5d-4002-88a1-2a22797a003f"

/** Fields of the search answer as Immich 3.2.0 and 4.0.1 send them, among many more. */
const asset = (id: string, fields: object = {}) => ({
  id,
  ownerId: ANNA,
  originalFileName: "IMG_2041.jpg",
  localDateTime: "2026-12-11T08:44:00.000Z",
  exifInfo: { latitude: 48.13, longitude: 11.59, make: "Google", model: "Pixel 7", city: "Munich" },
  ...fields
})

type Handler = (request: IncomingMessage, response: ServerResponse, body: any) => void

/** An Immich on this machine; `routes` replaces an answer by its path. */
async function fakeImmich(t: TestContext, routes: Record<string, Handler> = {}) {
  const asked: { path: string; key: string | undefined; body: any }[] = []
  const json = (answer: object) => (_: IncomingMessage, response: ServerResponse) => {
    response.setHeader("content-type", "application/json")
    response.end(JSON.stringify(answer))
  }
  const answers: Record<string, Handler> = {
    "/api/server/version": json({ major: 3, minor: 2, patch: 0 }),
    "/api/api-keys/me": json({ name: "Colota", permissions: ["asset.read", "asset.view", "user.read"] }),
    "/api/users/me": json({ id: ANNA, email: "anna@photos.example", name: "Anna" }),
    "/api/search/metadata": json({ assets: { items: [asset(PHOTO)], nextCursor: null } }),
    ...routes
  }
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
    const key = request.headers["x-api-key"] as string | undefined
    asked.push({ path: request.url!, key, body })
    const answer = answers[request.url!.split("?")[0]]
    if (!answer) response.writeHead(404).end()
    else answer(request, response, body)
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  t.after(() => server.close())
  return { address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked }
}

async function startWith(t: TestContext, routes?: Record<string, Handler>) {
  const server = await start(t)
  const immich = await fakeImmich(t, routes)
  const as = (method: "GET" | "PUT" | "DELETE", url: string, payload?: object, session = server.session) =>
    server.app.inject({ method, url, payload, cookies: { "__Host-session": session } })
  const connect = (fields: object = {}, session?: string) =>
    as("PUT", "/api/immich", { address: immich.address, openAddress: "", ...fields }, session)
  const read = async (session?: string) => (await as("GET", "/api/immich", undefined, session)).json().immich
  const ask = (url: string, key = KEY) =>
    server.app.inject({ url, headers: { "x-immich-key": key }, cookies: { "__Host-session": server.session } })
  const addBen = async () => {
    const { token } = (
      await server.app.inject({ method: "POST", url: "/api/invites", cookies: { "__Host-session": server.session } })
    ).json()
    const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
    const accepted = await server.app.inject({
      method: "POST",
      url: "/api/invites/accept",
      payload: { token, ...ben }
    })
    return accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  }
  return { ...server, immich, as, connect, read, ask, addBen }
}

test("an admin connects Immich, and others see only where it opens", async (t) => {
  const { immich, connect, read, addBen } = await startWith(t)
  const ben = await addBen()
  const openAddress = "https://photos.example.com"

  assert.equal(await read(), null)
  assert.equal((await connect({ openAddress }, ben)).statusCode, 403)
  assert.equal(await read(), null)

  assert.equal((await connect({ openAddress: ` ${openAddress}/ ` })).statusCode, 204)
  assert.deepEqual(await read(), { address: immich.address, openAddress })
  assert.deepEqual(await read(ben), { openAddress })

  assert.equal((await connect()).statusCode, 204)
  assert.deepEqual(await read(), { address: immich.address, openAddress: null })
})

test("only an admin removes Immich", async (t) => {
  const { as, connect, read, ask, addBen } = await startWith(t)
  const ben = await addBen()
  await connect()

  assert.equal((await as("DELETE", "/api/immich", undefined, ben)).statusCode, 403)
  assert.equal((await as("DELETE", "/api/immich")).statusCode, 204)
  assert.equal(await read(), null)
  assert.equal((await ask("/api/immich/photos?month=2026-12")).statusCode, 404)
})

test("an address that isn't an Immich this server can use is not stored", async (t) => {
  const version = (answer: string): Record<string, Handler> => ({
    "/api/server/version": (_, response) => void response.end(answer)
  })
  const { connect, read } = await startWith(t)
  const old = await fakeImmich(t, version('{"major":3,"minor":1,"patch":9}'))
  const other = await fakeImmich(t, version("<html>"))
  const another = await fakeImmich(t, version("null"))
  const moved = await fakeImmich(t, {
    "/api/server/version": (_, response) => void response.writeHead(301, { location: old.address }).end()
  })
  const refused: [object, RegExp][] = [
    [{ address: old.address }, /^Colota Server needs Immich 3.2 or newer, this one is 3.1$/],
    [{ address: other.address }, /can't be read/],
    [{ address: another.address }, /can't be read/],
    // Without its IP address the server can't tell whether the host is in the own network.
    [{ address: "http://immich.invalid" }, /can't be found$/],
    [{ address: moved.address }, /status 301/],
    // 192.0.2.0/24 is for documentation, so nothing on a real network has it.
    [{ address: "http://192.0.2.1" }, /needs https:\/\/$/],
    [{ address: "http://169.254.169.254" }, /needs https:\/\/$/],
    [{ address: "ftp://immich" }, /^The address Colota uses/],
    [{ address: "http://immich:2283/api" }, /^The address Colota uses/],
    [{ address: "http://anna:secret@immich:2283" }, /^The address Colota uses/],
    [{ openAddress: "javascript:alert(1)" }, /^The address for opening Immich/]
  ]
  for (const [fields, message] of refused) {
    const res = await connect(fields)
    assert.equal(res.statusCode, 400, JSON.stringify(fields))
    assert.match(res.json().detail, message)
  }
  assert.equal(await read(), null)
  // Following the redirect would have asked here twice.
  assert.equal(old.asked.length, 1)
})

test("a month's photos come from every page, cut down, without a partner's", async (t) => {
  const plain = "5162aaaa-dc5d-4002-88a1-2a22797a003f"
  const { immich, connect, ask } = await startWith(t, {
    "/api/search/metadata": (_, response, { cursor }) => {
      const items = cursor
        ? [
            asset(plain, {
              localDateTime: "2026-12-12T00:30:00.000Z",
              exifInfo: { latitude: null, longitude: null, make: null, model: null }
            })
          ]
        : [asset(PHOTO), asset("4dcfaaaa-dc5d-4002-88a1-2a22797a003f", { ownerId: PARTNER })]
      response.end(JSON.stringify({ assets: { items, nextCursor: cursor ? null : "page-2" } }))
    }
  })
  await connect()

  const res = await ask("/api/immich/photos?month=2026-12")

  assert.deepEqual(res.json(), [
    { id: PHOTO, takenAt: Date.UTC(2026, 11, 11, 8, 44) / 1000, latitude: 48.13, longitude: 11.59, camera: true },
    { id: plain, takenAt: Date.UTC(2026, 11, 12, 0, 30) / 1000, camera: false }
  ])
  const searches = immich.asked.filter(({ path }) => path === "/api/search/metadata")
  assert.deepEqual(
    searches.map(({ key, body }) => [key, body.cursor]),
    [
      [KEY, undefined],
      [KEY, "page-2"]
    ]
  )
  // Immich searches by UTC, so a day more on both sides holds every local clock.
  assert.deepEqual(searches[0].body.filter, {
    takenAt: { gte: "2026-11-30T00:00:00.000Z", lt: "2027-01-02T00:00:00.000Z" },
    visibility: { eq: "timeline" },
    type: { eq: "IMAGE" },
    trashedAt: { eq: null }
  })
})

test("a picture passes through with its type, and anything else is refused", async (t) => {
  const svg = "9b660000-dc5d-4002-88a1-2a22797a003f"
  const deleted = "f6450000-dc5d-4002-88a1-2a22797a003f"
  const moved = "55f90000-dc5d-4002-88a1-2a22797a003f"
  const image = Buffer.from("not a real picture")
  const { immich, connect, ask } = await startWith(t, {
    [`/api/assets/${PHOTO}/thumbnail`]: (_, response) =>
      void response.writeHead(200, { "content-type": "image/webp" }).end(image),
    [`/api/assets/${svg}/thumbnail`]: (_, response) =>
      void response.writeHead(200, { "content-type": "image/svg+xml" }).end("<svg/>"),
    [`/api/assets/${deleted}/thumbnail`]: (_, response) => void response.writeHead(400).end(),
    [`/api/assets/${moved}/thumbnail`]: (_, response) =>
      void response.writeHead(302, { location: `/api/assets/${PHOTO}/thumbnail` }).end()
  })
  await connect()

  const res = await ask(`/api/immich/photos/${PHOTO}?size=preview`)
  assert.equal(res.headers["content-type"], "image/webp")
  assert.equal(res.headers["cache-control"], "no-store")
  assert.equal(res.headers["x-content-type-options"], "nosniff")
  assert.deepEqual(res.rawPayload, image)
  assert.deepEqual(immich.asked.at(-1), {
    path: `/api/assets/${PHOTO}/thumbnail?size=preview`,
    key: KEY,
    body: undefined
  })

  const errors = t.mock.method(console, "error", () => {})
  assert.equal((await ask(`/api/immich/photos/${svg}?size=thumbnail`)).statusCode, 502)
  assert.equal((await ask(`/api/immich/photos/${moved}?size=thumbnail`)).statusCode, 502)
  assert.equal((await ask(`/api/immich/photos/${deleted}?size=thumbnail`)).statusCode, 404)
  assert.equal(errors.mock.callCount(), 2)
  assert.ok(!errors.mock.calls.some(({ arguments: [line] }) => line.includes(KEY)))

  const before = immich.asked.length
  assert.equal((await ask(`/api/immich/photos/${PHOTO}?size=fullsize`)).statusCode, 400)
  assert.equal((await ask("/api/immich/photos/..%2F..%2Fusers?size=preview")).statusCode, 400)
  assert.equal((await ask("/api/immich/photos?month=2026-13")).statusCode, 400)
  assert.equal(immich.asked.length, before)
})

test("the key's account and permissions are read, also when it may not read the account", async (t) => {
  let permissions = ["asset.read", "asset.view", "user.read"]
  const { connect, ask } = await startWith(t, {
    "/api/api-keys/me": (_, response) => void response.end(JSON.stringify({ permissions }))
  })
  await connect()

  assert.deepEqual((await ask("/api/immich/account")).json(), { email: "anna@photos.example", permissions })
  permissions = ["all"]
  assert.equal((await ask("/api/immich/account")).json().email, "anna@photos.example")
  permissions = ["asset.read"]
  assert.deepEqual((await ask("/api/immich/account")).json(), { email: null, permissions })
  assert.equal((await ask("/api/immich/account", "")).statusCode, 400)
})

test("a key Immich refuses answers 403, since a 401 would sign the browser out", async (t) => {
  const { connect, ask } = await startWith(t, {
    "/api/api-keys/me": (_, response) => void response.writeHead(401).end()
  })
  await connect()

  const res = await ask("/api/immich/account")
  assert.equal(res.statusCode, 403)
  assert.equal(res.json().detail, "Immich doesn't accept this API key")
})

test("an answer of another shape than Immich's is a 502", async (t) => {
  const other: Handler = (_, response) => void response.end("{}")
  const { connect, ask } = await startWith(t, { "/api/api-keys/me": other, "/api/search/metadata": other })
  await connect()
  t.mock.method(console, "error", () => {})

  for (const url of ["/api/immich/account", "/api/immich/photos?month=2026-12"]) {
    assert.equal((await ask(url)).statusCode, 502, url)
  }
})

test("looking at photos doesn't use up the limit for history reads", async (t) => {
  const { pool, superuser, as, connect, ask } = await startWith(t)
  await connect()
  const { rows } = await superuser.query("select id from users")
  const exhaust = (count: () => Promise<unknown>) =>
    assert.rejects(async () => {
      for (;;) await count()
    })

  await exhaust(() => countSessionRead(pool, rows[0].id))
  assert.equal((await ask("/api/immich/photos?month=2026-12")).statusCode, 200)
  assert.equal((await as("GET", "/api/immich")).statusCode, 429)
  assert.equal((await connect()).statusCode, 429)
  assert.equal((await as("DELETE", "/api/immich")).statusCode, 429)

  await exhaust(() => countPhotoRead(pool, rows[0].id))
  for (const url of [
    "/api/immich/account",
    "/api/immich/photos?month=2026-12",
    `/api/immich/photos/${PHOTO}?size=preview`
  ])
    assert.equal((await ask(url)).statusCode, 429, url)
})
