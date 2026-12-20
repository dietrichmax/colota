import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { type TestContext, test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { writeBackup } from "../src/backups/writeBackup.ts"
import { countSessionRead } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { anna, start } from "./phone.ts"

const ownTiles = {
  style: "https://tiles.example.org/style.json?key=secret",
  dark: "https://tiles.example.org/dark.json?key=secret",
  attribution: "© Example Tiles"
}

async function mapServer(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "colota-map-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const server = await start(t, { COLOTA_BACKUP_DIR: dir })
  const as = (method: "GET" | "PUT" | "POST", url: string, payload?: object, session = server.session) =>
    server.app.inject({ method, url, payload, cookies: { "__Host-session": session } })
  const read = async (session?: string) => (await as("GET", "/api/map", undefined, session)).json().map
  const store = (map: object, session?: string) => as("PUT", "/api/map", map, session)
  return { ...server, dir, as, read, store }
}

test("everyone on the server reads the street map an admin stores, and maps.mxd.codes before that", async (t) => {
  const { as, app, read, store } = await mapServer(t)
  const { token } = (await as("POST", "/api/invites")).json()
  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
  const accepted = await app.inject({ method: "POST", url: "/api/invites/accept", payload: { token, ...ben } })
  const bensSession = accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value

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
    // The licence of nearly every map asks for its credits.
    [{ attribution: "  " }, /^The map needs its attribution/],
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

  await store({ style: " http://localhost:8080/s.json\n", dark: "", attribution: " © Local " })

  assert.deepEqual(await read(), { style: "http://localhost:8080/s.json", dark: null, attribution: "© Local" })
})

test("a restore brings back the street map of the backup", async (t) => {
  const { as, dir, pool, read, store } = await mapServer(t)
  await store(ownTiles)
  const name = basename(await writeBackup(pool, dir, "scheduled"))
  await store({ style: "", dark: "", attribution: "" })
  assert.equal(await read(), null)

  assert.equal((await as("POST", "/api/backups/restore", { name, password: anna.password })).statusCode, 202)
  while ((await as("GET", "/api/backups")).json().restore.state === "running") await sleep(20)

  assert.deepEqual(await read(), ownTiles)
})

test("reading and storing the map count as session reads", async (t) => {
  const { as, pool, superuser, store } = await mapServer(t)
  const { rows } = await superuser.query("select id from users where email = $1", [anna.email])

  await assert.rejects(async () => {
    for (;;) await countSessionRead(pool, rows[0].id)
  })

  assert.equal((await store(ownTiles)).statusCode, 429)
  assert.equal((await as("GET", "/api/map")).statusCode, 429)
})
