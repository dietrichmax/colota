import assert from "node:assert/strict"
import { createServer, type IncomingMessage, request, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { type TestContext, test } from "node:test"
import { setTimeout } from "node:timers/promises"
import { countPhotoRead, countPhotoUpload, countSessionRead } from "../src/http/limits.ts"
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
  type: "IMAGE",
  visibility: "timeline",
  isTrashed: false,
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
    try {
      for await (const chunk of request) chunks.push(chunk)
    } catch {
      // The upload was broken off.
      return
    }
    const bytes = Buffer.concat(chunks)
    const isJson = request.headers["content-type"] === "application/json"
    const body = isJson ? JSON.parse(bytes.toString()) : bytes.length ? bytes : undefined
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
  const as = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, session = server.session) =>
    server.app.inject({ method, url, payload, cookies: { "__Host-session": session } })
  const connect = (fields: object = {}, session?: string) =>
    as("PUT", "/api/immich", { address: immich.address, openAddress: "", ...fields }, session)
  const read = async (session?: string) => (await as("GET", "/api/immich", undefined, session)).json().immich
  /** The `connection` of the address in use, read from the database, since the route counts its requests. */
  const connection = async () =>
    (await server.superuser.query("select immich_connection as name from setup")).rows[0].name as string
  /** As the browser asks: with the key and the `connection` it read the key for. */
  const ask = async (url: string, fields: object = {}) =>
    as("POST", url, { key: KEY, connection: await connection(), ...fields })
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
  return { ...server, immich, as, connect, read, connection, ask, addBen }
}

test("an admin connects Immich, and others see only where it opens", async (t) => {
  const { immich, connect, read, connection, addBen } = await startWith(t)
  const ben = await addBen()
  const openAddress = "https://photos.example.com"

  assert.equal(await read(), null)
  assert.equal((await connect({ openAddress }, ben)).statusCode, 403)
  assert.equal(await read(), null)

  assert.equal((await connect({ openAddress: ` ${openAddress}/ ` })).statusCode, 204)
  const name = await connection()
  assert.deepEqual(await read(), { address: immich.address, openAddress, connection: name })
  assert.deepEqual(await read(ben), { openAddress, connection: name })

  // The same address keeps its `connection`, so keys read for it still work.
  assert.equal((await connect()).statusCode, 204)
  assert.deepEqual(await read(), { address: immich.address, openAddress: null, connection: name })
})

test("a key stored or read for one Immich address is never sent to another", async (t) => {
  const { superuser, as, connect, connection, ask } = await startWith(t)
  const other = await fakeImmich(t)
  const lists = async () => (await superuser.query("select from photos")).rowCount
  const storeList = () =>
    superuser.query(
      "insert into photos (user_id, household_id, version, photos) select id, household_id, 1, '' from users"
    )
  await connect()
  await storeList()

  // The address for opening Immich gets no key, so changing it keeps the lists.
  assert.equal((await connect({ openAddress: "https://photos.example.com" })).statusCode, 204)
  assert.equal(await lists(), 1)

  const before = await connection()
  assert.equal((await connect({ address: other.address })).statusCode, 204)
  assert.equal(await lists(), 0)
  // A page that was open during the change still holds the key.
  assert.equal((await ask("/api/immich/photos", { month: "2026-12", connection: before })).statusCode, 409)
  assert.ok(!other.asked.some(({ key }) => key))

  await storeList()
  assert.equal((await as("DELETE", "/api/immich")).statusCode, 204)
  assert.equal(await lists(), 0)
  // A list stored while no Immich was connected belongs to none, so it is deleted too.
  await storeList()
  assert.equal((await connect()).statusCode, 204)
  assert.equal(await lists(), 0)
})

test("hidden photos stay hidden when an admin changes or removes the address of Immich", async (t) => {
  const { superuser, as, connect } = await startWith(t)
  const other = await fakeImmich(t)
  await connect()
  await superuser.query(
    "insert into photo_choices (user_id, household_id, version, choices) select id, household_id, 1, '' from users"
  )
  assert.equal((await connect({ address: other.address })).statusCode, 204)
  assert.equal((await as("DELETE", "/api/immich")).statusCode, 204)
  assert.equal((await superuser.query("select from photo_choices")).rowCount, 1)
})

test("only an admin removes Immich", async (t) => {
  const { as, connect, read, ask, addBen } = await startWith(t)
  const ben = await addBen()
  await connect()

  assert.equal((await as("DELETE", "/api/immich", undefined, ben)).statusCode, 403)
  assert.equal((await as("DELETE", "/api/immich")).statusCode, 204)
  assert.equal(await read(), null)
  assert.equal((await ask("/api/immich/photos", { month: "2026-12" })).statusCode, 404)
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

  const res = await ask("/api/immich/photos", { month: "2026-12" })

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

  const res = await ask(`/api/immich/photos/${PHOTO}`, { size: "preview" })
  assert.equal(res.headers["content-type"], "image/webp")
  assert.equal(res.headers["cache-control"], "no-store")
  assert.equal(res.headers["x-content-type-options"], "nosniff")
  assert.deepEqual(res.rawPayload, image)
  assert.deepEqual(immich.asked.at(-1), {
    // With the edits, or what the user cut away in Immich would show here.
    path: `/api/assets/${PHOTO}/thumbnail?size=preview&edited=true`,
    key: KEY,
    body: undefined
  })

  const errors = t.mock.method(console, "error", () => {})
  assert.equal((await ask(`/api/immich/photos/${svg}`, { size: "thumbnail" })).statusCode, 502)
  assert.equal((await ask(`/api/immich/photos/${moved}`, { size: "thumbnail" })).statusCode, 502)
  assert.equal((await ask(`/api/immich/photos/${deleted}`, { size: "thumbnail" })).statusCode, 404)
  assert.equal(errors.mock.callCount(), 2)
  assert.ok(!errors.mock.calls.some(({ arguments: [line] }) => line.includes(KEY)))

  const before = immich.asked.length
  assert.equal((await ask(`/api/immich/photos/${PHOTO}`, { size: "fullsize" })).statusCode, 400)
  assert.equal((await ask("/api/immich/photos/..%2F..%2Fusers", { size: "preview" })).statusCode, 400)
  assert.equal((await ask("/api/immich/photos", { month: "2026-13" })).statusCode, 400)
  assert.equal(immich.asked.length, before)
})

test("the key's account and permissions are read, also when it may not read the account", async (t) => {
  let permissions = ["asset.read", "asset.view", "user.read"]
  const { as, connect, connection, ask } = await startWith(t, {
    "/api/api-keys/me": (_, response) => void response.end(JSON.stringify({ permissions }))
  })
  await connect()

  assert.deepEqual((await ask("/api/immich/account")).json(), { email: "anna@photos.example", permissions })
  permissions = ["all"]
  assert.equal((await ask("/api/immich/account")).json().email, "anna@photos.example")
  permissions = ["asset.read"]
  assert.deepEqual((await ask("/api/immich/account")).json(), { email: null, permissions })
  assert.equal((await ask("/api/immich/account", { key: "" })).statusCode, 400)
  assert.equal((await as("POST", "/api/immich/account", { connection: await connection() })).statusCode, 400)
})

test("a key that passed through is in no table and no log line", async (t) => {
  const { superuser, connect, ask } = await startWith(t, {
    "/api/search/metadata": (_, response) => void response.writeHead(500).end()
  })
  await connect()
  const lines: string[] = []
  for (const method of ["log", "warn", "error"] as const) {
    t.mock.method(console, method, (...parts: unknown[]) => void lines.push(parts.join(" ")))
  }

  assert.equal((await ask("/api/immich/account")).statusCode, 200)
  assert.equal((await ask("/api/immich/photos", { month: "2026-12" })).statusCode, 502)
  assert.equal((await ask(`/api/immich/photos/${PHOTO}`, { size: "preview" })).statusCode, 404)

  assert.equal(lines.length, 1)
  assert.ok(!lines.join().includes(KEY))
  const { rows: tables } = await superuser.query("select tablename from pg_tables where schemaname = 'public'")
  for (const { tablename } of tables) {
    const { rows } = await superuser.query(`select t::text as row from "${tablename}" t`)
    assert.ok(!rows.some(({ row }) => row.includes(KEY)), tablename)
  }
})

test("videos, hidden photos and photos whose ID isn't a UUID don't reach the browser", async (t) => {
  const id = (start: string) => `${start}-dc5d-4002-88a1-2a22797a003f`
  const { connect, ask } = await startWith(t, {
    "/api/search/metadata": (_, response) => {
      const items = [
        asset(PHOTO),
        // A browser would put this ID into a request path on its own server.
        asset("../../me"),
        asset(id("11110000"), { type: "VIDEO" }),
        asset(id("22220000"), { visibility: "archive" }),
        asset(id("33330000"), { isTrashed: true })
      ]
      response.end(JSON.stringify({ assets: { items, nextCursor: null } }))
    }
  })
  await connect()

  const photos = (await ask("/api/immich/photos", { month: "2026-12" })).json()
  assert.deepEqual(
    photos.map((photo: { id: string }) => photo.id),
    [PHOTO]
  )
})

test("an answer from Immich that never ends is cut off", async (t) => {
  let pages = 0
  let items: object[] | null = null
  const { connect, ask } = await startWith(t, {
    "/api/search/metadata": (_, response) => {
      pages++
      if (items) return void response.end(JSON.stringify({ assets: { items, nextCursor: "next" } }))
      // More than the server reads of one answer, and it never ends.
      for (let part = 0; part < 17; part++) response.write("x".repeat(1 << 20))
    }
  })
  await connect()
  t.mock.method(console, "error", () => {})

  assert.equal((await ask("/api/immich/photos", { month: "2026-12" })).statusCode, 502)
  items = []
  pages = 0
  assert.equal((await ask("/api/immich/photos", { month: "2026-12" })).statusCode, 502)
  assert.equal(pages, 100)
  // More photos in a page than the server asked for.
  items = Array.from({ length: 1001 }, () => asset(PHOTO))
  pages = 0
  assert.equal((await ask("/api/immich/photos", { month: "2026-12" })).statusCode, 502)
  assert.equal(pages, 1)
})

test("a key Immich refuses answers 403, since a 401 would sign the browser out", async (t) => {
  let status = 401
  const { connect, ask } = await startWith(t, {
    "/api/api-keys/me": (_, response) => void response.writeHead(status).end()
  })
  await connect()

  const res = await ask("/api/immich/account")
  assert.equal(res.statusCode, 403)
  assert.equal(res.json().detail, "Immich doesn't accept this API key")
  status = 403
  assert.equal((await ask("/api/immich/account")).json().detail, "This API key is missing a permission")
})

test("an answer that doesn't have the shape of Immich's is a 502", async (t) => {
  const other: Handler = (_, response) => void response.end("{}")
  const { connect, ask } = await startWith(t, { "/api/api-keys/me": other, "/api/search/metadata": other })
  await connect()
  t.mock.method(console, "error", () => {})

  assert.equal((await ask("/api/immich/account")).statusCode, 502)
  assert.equal((await ask("/api/immich/photos", { month: "2026-12" })).statusCode, 502)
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
  assert.equal((await ask("/api/immich/photos", { month: "2026-12" })).statusCode, 200)
  assert.equal((await as("GET", "/api/immich")).statusCode, 429)
  assert.equal((await connect()).statusCode, 429)
  assert.equal((await as("DELETE", "/api/immich")).statusCode, 429)

  await exhaust(() => countPhotoRead(pool, rows[0].id))
  assert.equal((await ask("/api/immich/account")).statusCode, 429)
  assert.equal((await ask("/api/immich/photos", { month: "2026-12" })).statusCode, 429)
  assert.equal((await ask(`/api/immich/photos/${PHOTO}`, { size: "preview" })).statusCode, 429)
})

const HEAD = { key: KEY, name: 'Café "Isar".jpg', takenAt: Date.UTC(2026, 11, 4, 8, 52) / 1000 }
const LOCATION = { latitude: 48.135, longitude: -11.5825 }
const accepts =
  (status: "created" | "duplicate"): Handler =>
  (_, response) =>
    void response.writeHead(status === "created" ? 201 : 200).end(JSON.stringify({ id: PHOTO, status }))

function bodyOf(photo: Buffer, fields: object): Buffer<ArrayBuffer> {
  const head = Buffer.from(JSON.stringify({ ...HEAD, size: photo.length, ...fields }))
  const length = Buffer.alloc(4)
  length.writeUInt32BE(head.length)
  return Buffer.concat([length, head, photo])
}

/** Sends a photo as the browser does, over a real connection, since a refused upload has to be answered on it. */
async function startUploads(t: TestContext, routes: Record<string, Handler>) {
  const server = await startWith(t, routes)
  await server.connect()
  const url = await server.app.listen({ port: 0, host: "127.0.0.1" })
  const upload = async (photo: Buffer, fields: object = {}) =>
    fetch(`${url}/api/immich/photos/upload`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", cookie: `__Host-session=${server.session}` },
      body: bodyOf(photo, { connection: await server.connection(), ...fields })
    })
  return { ...server, url, upload }
}

test("an uploaded photo reaches Immich unchanged, with the added location in a file beside it", async (t) => {
  const { immich, upload } = await startUploads(t, { "/api/assets": accepts("created") })
  // Larger than the body any other route takes.
  const photo = Buffer.alloc(6 * 1024 * 1024, "photo")

  const res = await upload(photo, { location: LOCATION })

  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { id: PHOTO })
  const { key, body } = immich.asked.at(-1)!
  assert.equal(key, KEY)
  const at = body.indexOf(photo)
  assert.ok(at > 0)
  const before = body.subarray(0, at).toString()
  assert.equal(before.match(/name="fileCreatedAt"\r\n\r\n(.*)\r\n/)[1], "2026-12-04T08:52:00.000Z")
  assert.match(before, /name="assetData"; filename="Café %22Isar%22.jpg"/)
  assert.match(before, /name="sidecarData"; filename="[^"]*.xmp"/)
  assert.match(before, /exif:GPSLatitude="48,8.10000N" exif:GPSLongitude="11,34.95000W"/)
  // Without it Immich would show the photo at another hour.
  assert.match(before, /exif:DateTimeOriginal="2026-12-04T08:52:00"/)
  // Immich refuses this field together with an XMP file.
  assert.doesNotMatch(before, /name="filename"/)
})

test("a photo that keeps its location is passed on without one, and one Immich has already gives its ID", async (t) => {
  const { immich, upload } = await startUploads(t, { "/api/assets": accepts("duplicate") })

  assert.deepEqual(await (await upload(Buffer.from("photo"))).json(), { id: PHOTO })
  assert.doesNotMatch(immich.asked.at(-1)!.body.toString(), /sidecarData/)
})

test("an upload Immich refuses is answered with the reason, also before the photo has arrived", async (t) => {
  let status = 413
  const { upload } = await startUploads(t, { "/api/assets": (_, response) => void response.writeHead(status).end() })
  t.mock.method(console, "error", () => {})
  const photo = Buffer.alloc(20 * 1024 * 1024)
  for (const [immich, own] of [
    [413, 413],
    [400, 422],
    [403, 403],
    [500, 502]
  ]) {
    status = immich
    assert.equal((await upload(photo)).status, own)
  }
})

test("Immich can refuse an upload without reading it", async (t) => {
  const { connect, upload } = await startUploads(t, {})
  const refusing = createServer((request, response) => {
    if (request.url === "/api/server/version") return void response.end('{"major":3,"minor":2,"patch":0}')
    response.writeHead(413).end()
  })
  await new Promise<void>((done) => refusing.listen(0, "127.0.0.1", done))
  t.after(() => refusing.close().closeAllConnections())
  await connect({ address: `http://127.0.0.1:${(refusing.address() as AddressInfo).port}` })

  for (let i = 0; i < 3; i++) assert.equal((await upload(Buffer.alloc(20 * 1024 * 1024))).status, 413)
})

test(
  "the start of an upload can arrive in pieces, and one that ends in it is refused",
  { timeout: 20_000 },
  async (t) => {
    const { session, connection, immich, url } = await startUploads(t, { "/api/assets": accepts("created") })
    const photo = Buffer.from("photo")
    const body = bodyOf(photo, { connection: await connection() })
    const send = (...pieces: Buffer[]) =>
      new Promise<number>((done, failed) => {
        const sent = request(
          `${url}/api/immich/photos/upload`,
          {
            method: "POST",
            headers: { "content-type": "application/octet-stream", cookie: `__Host-session=${session}` }
          },
          (response) => done(response.resume().statusCode!)
        )
        sent.on("error", failed)
        sent.flushHeaders()
        void (async () => {
          for (const piece of pieces) {
            sent.write(piece)
            await setTimeout(30)
          }
          sent.end()
        })()
      })

    for (const cut of [2, 4, 20, body.length - photo.length]) {
      assert.equal(await send(body.subarray(0, cut), body.subarray(cut)), 200)
      assert.ok(immich.asked.at(-1)!.body.includes(photo))
    }
    const before = immich.asked.length
    for (const end of [0, 2, 4, 20]) assert.equal(await send(body.subarray(0, end)), 400)
    assert.equal(immich.asked.length, before)
  }
)

test("an upload that breaks a rule never reaches Immich", async (t) => {
  const { immich, upload } = await startUploads(t, { "/api/assets": accepts("created") })
  const photo = Buffer.from("photo")
  const before = immich.asked.length

  assert.equal((await upload(photo, { size: 100 * 1024 * 1024 + 1 })).status, 400)
  assert.equal((await upload(photo, { location: { latitude: 91, longitude: 0 } })).status, 400)
  assert.equal((await upload(photo, { location: { latitude: 48 } })).status, 400)
  assert.equal((await upload(photo, { key: "" })).status, 400)
  assert.equal((await upload(photo, { name: "x".repeat(5000) })).status, 400)
  // An admin connected another Immich since the page was opened.
  assert.equal((await upload(photo, { connection: "another" })).status, 409)
  assert.equal(immich.asked.length, before)
})

test("a photo that ends early or late is no photo in Immich", async (t) => {
  let stored = 0
  const { upload } = await startUploads(t, {
    "/api/assets": (request, response, body) => {
      stored++
      accepts("created")(request, response, body)
    }
  })
  const photo = Buffer.alloc(1024 * 1024)

  assert.equal((await upload(photo, { size: photo.length + 1 })).status, 400)
  assert.equal((await upload(photo, { size: photo.length - 1 })).status, 400)
  assert.equal(stored, 0)
})

test("an uploaded photo is ready once Immich has made its thumbnail", async (t) => {
  let fields = {}
  const { connect, ask } = await startWith(t, {
    [`/api/assets/${PHOTO}`]: (_, response) => void response.end(JSON.stringify(asset(PHOTO, fields)))
  })
  await connect()
  const read = async () => (await ask(`/api/immich/photos/${PHOTO}/uploaded`)).json()

  const { photo, ...state } = await read()
  assert.deepEqual([photo.id, photo.takenAt], [PHOTO, Date.UTC(2026, 11, 11, 8, 44) / 1000])
  assert.deepEqual(state, { ready: false, shows: true })
  fields = { thumbhash: "aGFzaA==", isTrashed: true }
  assert.deepEqual({ ...(await read()), photo: null }, { photo: null, ready: true, shows: false })
})

test("uploads have a limit of their own, counted before the photo is read", async (t) => {
  const { pool, superuser, immich, ask, upload } = await startUploads(t, { "/api/assets": accepts("created") })
  const { rows } = await superuser.query("select id from users")
  const before = immich.asked.length
  for (let i = 0; i < 1000; i++) await countPhotoUpload(pool, rows[0].id)

  const res = await upload(Buffer.from("photo"))
  assert.equal(res.status, 429)
  assert.ok(Number(res.headers.get("retry-after")) > 0)
  assert.equal(immich.asked.length, before)
  assert.equal((await ask("/api/immich/account")).statusCode, 200)
})
