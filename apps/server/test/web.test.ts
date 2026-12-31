import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { brotliDecompressSync, gunzipSync } from "node:zlib"
import type { FastifyInstance } from "fastify"
import { buildApp } from "../src/app.ts"
import { BackupJobs } from "../src/backups/backupJobs.ts"
import { migrate } from "../src/db/database.ts"
import { loadWeb } from "../src/web/files.ts"
import { tokensCss, TOKENS_FILE } from "../web/scripts/tokens.ts"
import { createDatabase } from "./database.ts"
import { anna } from "./phone.ts"

const html = `<!doctype html><html><head><title>Colota</title></head><body>${"<div id=root></div>".repeat(20)}</body></html>`
const script = "console.log('colota')".repeat(20)
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

function webDir(t: TestContext, files: Record<string, string | Buffer>) {
  const dir = mkdtempSync(join(tmpdir(), "colota-web-"))
  t.after(() => rmSync(dir, { recursive: true }))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  return dir
}

async function start(t: TestContext, files: Record<string, string | Buffer>) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool, {}, loadWeb(webDir(t, files)))
  t.after(() => app.close())
  return app
}

/** Anna sets up the server, as the admin who stores the maps for everyone on it. */
async function mapAdmin(app: FastifyInstance) {
  const setup = await app.inject({ method: "POST", url: "/api/setup", payload: anna })
  const cookies = { "__Host-session": setup.cookies.find((cookie) => cookie.name === "__Host-session")!.value }
  const send = async (method: "PUT" | "POST", url: string, payload: object) => {
    const res = await app.inject({ method, url, payload, cookies })
    assert.equal(res.statusCode, 204, res.body)
  }
  return {
    storeMap: (map: { style: string; dark: string; attribution: string; elevation: boolean }) =>
      send("PUT", "/api/map", map),
    addLayer: (layer: object) => send("POST", "/api/map/layers", layer)
  }
}

/** The basemap the page's tag names, read the way a browser unescapes an attribute. */
function mapIn(body: string) {
  const [, content] = /<meta name="colota-map" content="([^"]*)"><\/head>/.exec(body)!
  const unescaped = content.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">")
  return JSON.parse(unescaped.replaceAll("&amp;", "&"))
}

const built = { "index.html": html, "assets/index-abc.js": script, "logo.png": png }

test("a browser gets the web UI without a login, under a CSP that allows only the server's own scripts", async (t) => {
  const app = await start(t, built)

  const res = await app.inject("/")

  assert.equal(res.statusCode, 200)
  assert.equal(mapIn(res.body), null)
  assert.equal(res.headers["content-type"], "text/html; charset=utf-8")
  assert.equal(
    res.headers["content-security-policy"],
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src 'self' https://maps.mxd.codes; " +
      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  )
  assert.equal(res.headers["x-content-type-options"], "nosniff")
  assert.equal(res.headers["referrer-policy"], "no-referrer")
  assert.equal(res.headers["cache-control"], "no-store")
  assert.equal(res.headers["cross-origin-opener-policy"], "same-origin")
  const permissions = String(res.headers["permissions-policy"])
  assert.match(permissions, /geolocation=\(\)/)
  // The copy buttons and the map's full screen button need these.
  assert.doesNotMatch(permissions, /clipboard-write|fullscreen/)
})

test("no other site can embed a page or an API answer, a refused one included", async (t) => {
  const app = await start(t, built)

  for (const [url, status] of [
    ["/", 200],
    ["/api/me", 401]
  ] as const) {
    const res = await app.inject(url)
    assert.equal(res.statusCode, status, url)
    assert.equal(res.headers["cross-origin-resource-policy"], "same-origin", url)
  }
})

const ownTiles = {
  style: "https://tiles.example.org/styles/light.json?key=a&b",
  dark: "https://dark.example.org/style.json",
  attribution: '© "Tiles" <Example>',
  elevation: false
}

test("an admin's basemap reaches the page and the CSP, so no browser loads maps.mxd.codes", async (t) => {
  const app = await start(t, built)
  const { storeMap } = await mapAdmin(app)
  await storeMap(ownTiles)

  const res = await app.inject({ url: "/", headers: { "accept-encoding": "br" } })

  const body = brotliDecompressSync(res.rawPayload).toString()
  assert.deepEqual(mapIn(body), ownTiles)
  assert.ok(!body.includes("<Example>"))
  const csp = String(res.headers["content-security-policy"])
  assert.match(csp, /connect-src 'self' https:\/\/tiles\.example\.org https:\/\/dark\.example\.org;/)
  assert.doesNotMatch(csp, /maps\.mxd\.codes/)
})

test("beside an admin's basemap the browser may load elevation data from maps.mxd.codes once the admin allows it", async (t) => {
  const app = await start(t, built)
  const { storeMap } = await mapAdmin(app)
  await storeMap({ ...ownTiles, elevation: true })

  const res = await app.inject("/")

  assert.equal(mapIn(res.body).elevation, true)
  assert.match(
    String(res.headers["content-security-policy"]),
    /connect-src 'self' https:\/\/tiles\.example\.org https:\/\/dark\.example\.org https:\/\/maps\.mxd\.codes;/
  )
})

test("an added layer reaches the CSP, its host named once, but not the page, which anyone can load", async (t) => {
  const app = await start(t, built)
  const { addLayer } = await mapAdmin(app)
  const aerial = {
    type: "raster",
    name: "Aerial",
    url: "https://aerial.example.org/{z}/{x}/{y}.png?key=a",
    attribution: "© Aerial",
    minZoom: 8,
    maxZoom: 20
  }
  await addLayer(aerial)
  await addLayer({ ...aerial, name: "Aerial 2" })

  const res = await app.inject("/")

  assert.equal(mapIn(res.body), null)
  assert.ok(!res.body.includes("aerial.example.org"), "a layer's address can carry a key")
  assert.match(
    String(res.headers["content-security-policy"]),
    /connect-src 'self' https:\/\/maps\.mxd\.codes https:\/\/aerial\.example\.org;/
  )
})

test("an empty style brings maps.mxd.codes back", async (t) => {
  const app = await start(t, built)
  const { storeMap } = await mapAdmin(app)
  await storeMap(ownTiles)
  assert.ok(mapIn((await app.inject("/")).body))
  await storeMap({ style: "", dark: "", attribution: "", elevation: false })

  const res = await app.inject("/")

  assert.equal(mapIn(res.body), null)
  assert.match(String(res.headers["content-security-policy"]), /connect-src 'self' https:\/\/maps\.mxd\.codes;/)
})

test("a $ in a style URL is written as it is, so it can't pull the rest of the page into the tag", async (t) => {
  const app = await start(t, built)
  const { storeMap } = await mapAdmin(app)
  await storeMap({ ...ownTiles, style: "https://tiles.example.org/s.json?k=a$`b$&", dark: "" })

  const res = await app.inject("/")

  assert.equal(mapIn(res.body).style, "https://tiles.example.org/s.json?k=a$`b$&")
  assert.equal(res.body.split("<title>").length, 2)
  // Without a style for dark mode the one above serves both.
  assert.match(String(res.headers["content-security-policy"]), /connect-src 'self' https:\/\/tiles\.example\.org;/)
})

test("the map's worker may reach any map, and the password's worker only this server", async (t) => {
  const app = await start(t, { ...built, "assets/maplibre-gl-worker-abc.js": script, "assets/worker-abc.js": script })
  const { storeMap } = await mapAdmin(app)
  await storeMap(ownTiles)
  const connectOf = async (url: string) =>
    /connect-src [^;]*/.exec(String((await app.inject(url)).headers["content-security-policy"]))?.[0]

  // It may load after the next change, while its page still names this map.
  assert.equal(await connectOf("/assets/maplibre-gl-worker-abc.js"), "connect-src 'self' https: http:")
  assert.equal(await connectOf("/assets/worker-abc.js"), "connect-src 'self'")
})

test("while a restore holds the setup, the page keeps the map read before it instead of waiting", async (t) => {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const jobs = new BackupJobs(db.pool, tmpdir())
  const app = buildApp(db.pool, {}, loadWeb(webDir(t, built)), undefined, jobs)
  t.after(() => app.close())
  await app.ready()
  const restoring = await db.superuser.connect()
  await restoring.query("begin; lock table setup in access exclusive mode")
  jobs.restore = { name: "a.backup", fromSetup: false, state: "running" }

  const res = await Promise.race([app.inject("/"), sleep(2000).then(() => null)])
  await restoring.query("rollback")
  restoring.release()

  assert.equal(res?.statusCode, 200)
})

test("a page without one head can't carry the map, so the start stops instead of serving a map the CSP blocks", async (t) => {
  await assert.rejects(start(t, { ...built, "index.html": "<!doctype html><div id=root></div>" }), /needs one <\/head>/)
})

test("a browser gets the file compressed the way it accepts, and a q=0 refusal counts", async (t) => {
  const app = await start(t, built)
  const get = (encoding?: string) =>
    app.inject({ url: "/assets/index-abc.js", headers: encoding ? { "accept-encoding": encoding } : {} })

  const br = await get("gzip, deflate, br")
  const gzip = await get("BR;q=0, GZIP")
  const plain = await get()

  assert.equal(br.headers["content-encoding"], "br")
  assert.equal(brotliDecompressSync(br.rawPayload).toString(), script)
  assert.equal(gzip.headers["content-encoding"], "gzip")
  assert.equal(gunzipSync(gzip.rawPayload).toString(), script)
  assert.equal(plain.headers["content-encoding"], undefined)
  assert.equal(plain.body, script)
  assert.equal(br.headers.vary, "accept-encoding")
  assert.equal(br.headers["content-type"], "text/javascript; charset=utf-8")
})

test("an image, already compressed, goes out as it is", async (t) => {
  const app = await start(t, built)

  const res = await app.inject({ url: "/logo.png", headers: { "accept-encoding": "br" } })

  assert.equal(res.headers["content-encoding"], undefined)
  assert.equal(res.headers["content-type"], "image/png")
  assert.deepEqual(res.rawPayload, png)
})

test("only the files of the build are served, so no path reaches anything else on the disk", async (t) => {
  const app = await start(t, built)

  for (const url of ["/index.html", "/assets/../index.html", "/assets/missing.js", "/settings", "/assets/"]) {
    const res = await app.inject(url)
    assert.notEqual(res.statusCode, 200, url)
    assert.equal(res.headers["content-type"], "application/problem+json; charset=utf-8", url)
  }
})

test("a build file of an unknown type stops the start instead of going out with a guessed type", (t) => {
  const dir = webDir(t, { "index.html": html, "notes.md": "hello" })

  assert.throws(() => loadWeb(dir), /unknown type: notes\.md/)
})

test("without a built web UI the server still answers the API", async (t) => {
  assert.equal(loadWeb(webDir(t, { "assets/index-abc.js": script })), undefined)
  const app = await start(t, {})

  assert.equal((await app.inject("/")).headers["content-type"], "application/problem+json; charset=utf-8")
  assert.equal((await app.inject("/health")).statusCode, 200)
})

test("the web UI's tokens.css is what its token script writes", () => {
  assert.equal(readFileSync(TOKENS_FILE, "utf8"), tokensCss(), "run npm run tokens")
})

test("the web UI shows the app's logo", () => {
  const logo = (path: string) => readFileSync(new URL(path, import.meta.url))
  assert.deepEqual(logo("../web/public/logo.svg"), logo("../../../packages/shared/logo/logo.svg"))
})
