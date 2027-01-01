import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { type TestContext, test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { writeBackup } from "../src/backups/writeBackup.ts"
import { countRead, countSessionRead } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { anna, start } from "./phone.ts"

const ownTiles = {
  style: "https://tiles.example.org/style.json?key=secret",
  dark: "https://tiles.example.org/dark.json?key=secret",
  attribution: "© Example Tiles",
  elevation: true
}

async function mapServer(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "colota-map-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const server = await start(t, { COLOTA_BACKUP_DIR: dir })
  const as = (method: "GET" | "PUT" | "POST" | "DELETE", url: string, payload?: object, session = server.session) =>
    server.app.inject({ method, url, payload, cookies: { "__Host-session": session } })
  const read = async (session?: string) => (await as("GET", "/api/map", undefined, session)).json().map
  const store = (map: object, session?: string) => as("PUT", "/api/map", map, session)
  const layers = async (session?: string) => (await as("GET", "/api/map", undefined, session)).json().layers
  const addBen = async () => {
    const { token } = (await as("POST", "/api/invites")).json()
    const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
    const accepted = await server.app.inject({
      method: "POST",
      url: "/api/invites/accept",
      payload: { token, ...ben }
    })
    return accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  }
  const phone = (token = server.token) =>
    server.app.inject({ url: "/v1/map/layers", headers: { authorization: `Bearer ${token}` } })
  return { ...server, dir, as, read, store, layers, addBen, phone }
}

const aerial = {
  type: "raster",
  name: "Bavaria aerial",
  url: "https://aerial.example.org/{z}/{x}/{y}.png?key=secret",
  attribution: "© Example Aerial",
  minZoom: 8,
  maxZoom: 20
}

test("everyone on the server reads the basemap an admin stores, and maps.mxd.codes before that", async (t) => {
  const { read, store, addBen } = await mapServer(t)
  const bensSession = await addBen()

  assert.equal(await read(bensSession), null)
  assert.equal((await store(ownTiles)).statusCode, 204)

  assert.deepEqual(await read(bensSession), ownTiles)
  // Every browser of the server loads it, so only an admin may send them all elsewhere.
  assert.equal((await store({ ...ownTiles, style: "https://other.example/s.json" }, bensSession)).statusCode, 403)
  assert.deepEqual(await read(), ownTiles)
})

test("a style the browser couldn't or shouldn't load is refused, without repeating its key", async (t) => {
  const { read, store } = await mapServer(t)
  const refused: [object, RegExp][] = [
    [{ style: "http://tiles.example.org/s.json?key=secret" }, /^The style needs/],
    [{ style: "https://user:secret@tiles.example.org/s.json" }, /^The style needs/],
    [{ style: "tiles.example.org/s.json?key=secret" }, /^The style needs/],
    // Its host goes into the CSP, which has no IPv6 literal and must not take a `;`.
    [{ style: "https://a;b/s.json?key=secret" }, /^The style needs/],
    [{ style: "http://[::1]:8080/s.json?key=secret" }, /^The style needs/],
    [{ style: "" }, /^The style needs/],
    [{ dark: "ftp://b.example/s?key=secret" }, /^The style for dark mode needs/],
    // PostgreSQL refuses a NUL.
    [{ attribution: "© a\u0000b secret" }, /attribution must match pattern/]
  ]
  for (const [fields, message] of refused) {
    const res = await store({ ...ownTiles, ...fields })
    assert.equal(res.statusCode, 400, JSON.stringify(fields))
    assert.match(res.json().detail, message)
    assert.ok(!res.body.includes("secret"))
  }
  assert.equal(await read(), null)
})

test("a style on this machine works for development, kept as its clean address", async (t) => {
  const { read, store } = await mapServer(t)

  await store({ style: " http://localhost:8080/s.json\n", dark: "", attribution: " © Local ", elevation: false })

  const map = { style: "http://localhost:8080/s.json", dark: null, attribution: "© Local", elevation: false }
  assert.deepEqual(await read(), map)
})

test("everyone reads the layers in the order admins added them, and only admins change them", async (t) => {
  const { as, layers, addBen } = await mapServer(t)
  const bensSession = await addBen()
  const terrain = { ...aerial, name: "Terrain", url: "http://localhost:8080/{z}/{x}/{y}" }

  assert.equal((await as("POST", "/api/map/layers", { ...aerial, name: " Bavaria aerial " })).statusCode, 204)
  assert.equal((await as("POST", "/api/map/layers", terrain)).statusCode, 204)
  const [first, second] = await layers(bensSession)
  assert.deepEqual(first, { ...aerial, id: first.id })
  assert.deepEqual(second, { ...terrain, id: second.id })

  const url = `/api/map/layers/${first.id}`
  assert.equal((await as("POST", "/api/map/layers", aerial, bensSession)).statusCode, 403)
  assert.equal((await as("PUT", url, terrain, bensSession)).statusCode, 403)
  assert.equal((await as("DELETE", url, undefined, bensSession)).statusCode, 403)
  assert.deepEqual(await layers(), [first, second])

  assert.equal((await as("PUT", url, { ...aerial, maxZoom: 18 })).statusCode, 204)
  assert.deepEqual(await layers(), [{ ...first, maxZoom: 18 }, second])
  assert.equal((await as("DELETE", url)).statusCode, 204)
  assert.deepEqual(await layers(), [second])
  // Another admin deleted it meanwhile, so a save must not pass for stored.
  assert.equal((await as("PUT", url, aerial)).statusCode, 404)
})

test("a paired phone reads the layers as the browser does, and not the basemap", async (t) => {
  const { as, app, store, layers, phone, pairPhone, remove, session } = await mapServer(t)
  assert.deepEqual((await phone()).json(), { layers: [] })

  await store(ownTiles)
  await as("POST", "/api/map/layers", aerial)
  const stored = await layers()
  assert.equal(stored[0].url, aerial.url)
  assert.deepEqual((await phone()).json(), { layers: stored })
  // A phone that records nothing for the account shows the history too.
  const second = await pairPhone("Tablet")
  assert.deepEqual((await phone(second)).json(), { layers: stored })

  // The addresses can hold a key, so they go to nobody else.
  await remove()
  assert.equal((await phone()).statusCode, 401)
  const cookies = { "__Host-session": session }
  assert.equal((await app.inject({ url: "/v1/map/layers", cookies })).statusCode, 401)
})

test("a phone's reads of the layers count against its limit", async (t) => {
  const { pool, superuser, phone } = await mapServer(t)
  const { rows } = await superuser.query("select id from devices")

  await assert.rejects(async () => {
    for (;;) await countRead(pool, rows[0].id)
  })

  assert.equal((await phone()).statusCode, 429)
})

test("a layer can be a map style, whose address has no tiles to name", async (t) => {
  const { as, layers } = await mapServer(t)
  // Without an attribution the browser shows the one the style names.
  const liberty = {
    ...aerial,
    type: "style",
    name: "OpenFreeMap",
    url: "https://tiles.openfreemap.org/styles/liberty",
    attribution: ""
  }

  assert.equal((await as("POST", "/api/map/layers", liberty)).statusCode, 204)

  const [layer] = await layers()
  assert.deepEqual(layer, { ...liberty, id: layer.id })
})

test("a layer the browser couldn't or shouldn't load is refused, without repeating its key", async (t) => {
  const { as, layers } = await mapServer(t)
  const refused: [object, RegExp][] = [
    [{ url: "http://aerial.example.org/{z}/{x}/{y}.png?key=secret" }, /^The tile URL needs/],
    // MapLibre fills in no {s}, and the CSP takes no such host.
    [{ url: "https://{s}.example.org/{z}/{x}/{y}.png?key=secret" }, /^The tile URL needs/],
    [{ url: "https://a;b/{z}/{x}/{y}.png?key=secret" }, /^The tile URL needs/],
    [{ url: "https://aerial.example.org/style.json?key=secret" }, /^The tile URL needs/],
    // A browser takes it for a path on this server, which would then see the tiles looked at.
    [{ url: "https:/aerial.example.org/{z}/{x}/{y}.png?key=secret" }, /^The tile URL needs/],
    [{ type: "style", url: "http://tiles.example.org/style.json?key=secret" }, /^The style needs/],
    [{ type: "wms" }, /type must be equal/],
    [{ name: " " }, /^The layer needs a name/],
    // A tile URL names no credits the browser could show instead, and the licence of nearly every map asks for them.
    [{ attribution: " " }, /^Raster tiles need their attribution/],
    [{ minZoom: 12, maxZoom: 11 }, /^Min zoom/],
    [{ maxZoom: 25 }, /maxZoom must be <= 24/],
    [{ name: "a\u0000b" }, /name must match pattern/]
  ]
  for (const [fields, message] of refused) {
    const res = await as("POST", "/api/map/layers", { ...aerial, ...fields })
    assert.equal(res.statusCode, 400, JSON.stringify(fields))
    assert.match(res.json().detail, message)
    assert.ok(!res.body.includes("secret"))
  }
  assert.deepEqual(await layers(), [])
})

test("layers stop at 20, before their hosts make the page's CSP header too long for a proxy", async (t) => {
  const { as, layers } = await mapServer(t)
  for (let i = 0; i < 20; i++) assert.equal((await as("POST", "/api/map/layers", aerial)).statusCode, 204)

  assert.equal((await as("POST", "/api/map/layers", aerial)).statusCode, 400)
  assert.equal((await layers()).length, 20)
})

test("a restore brings back the basemap and the layers of the backup", async (t) => {
  const { as, dir, pool, read, store, layers } = await mapServer(t)
  await store(ownTiles)
  await as("POST", "/api/map/layers", aerial)
  const [layer] = await layers()
  const name = basename(await writeBackup(pool, dir, "scheduled"))
  await store({ style: "", dark: "", attribution: "", elevation: false })
  await as("DELETE", `/api/map/layers/${layer.id}`)
  assert.equal(await read(), null)
  assert.deepEqual(await layers(), [])

  assert.equal((await as("POST", "/api/backups/restore", { name })).statusCode, 202)
  while ((await as("GET", "/api/backups")).json().restore.state === "running") await sleep(20)

  assert.deepEqual(await read(), ownTiles)
  assert.deepEqual(await layers(), [layer])
})

test("reading and storing the maps count as session reads", async (t) => {
  const { as, pool, superuser, store } = await mapServer(t)
  const { rows } = await superuser.query("select id from users where email = $1", [anna.email])

  await assert.rejects(async () => {
    for (;;) await countSessionRead(pool, rows[0].id)
  })

  assert.equal((await store(ownTiles)).statusCode, 429)
  const url = "/api/map/layers/00000000-0000-4000-8000-000000000000"
  assert.equal((await as("POST", "/api/map/layers", aerial)).statusCode, 429)
  assert.equal((await as("PUT", url, aerial)).statusCode, 429)
  assert.equal((await as("DELETE", url)).statusCode, 429)
  assert.equal((await as("GET", "/api/map")).statusCode, 429)
})
