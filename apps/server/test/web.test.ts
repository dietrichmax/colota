import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { brotliDecompressSync, gunzipSync } from "node:zlib"
import pg from "pg"
import { buildApp } from "../src/app.ts"
import { loadWeb } from "../src/web/files.ts"
import { tokensCss, TOKENS_FILE } from "../web/scripts/tokens.ts"

const html = "<!doctype html><div id=root></div>".repeat(20)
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

function start(t: TestContext, files: Record<string, string | Buffer>) {
  // Never connected: serving the web UI must not need the database.
  const pool = new pg.Pool({ connectionString: "postgres://nobody@127.0.0.1:1/none" })
  const app = buildApp(pool, {}, loadWeb(webDir(t, files)))
  t.after(() => app.close())
  return app
}

const built = { "index.html": html, "assets/index-abc.js": script, "logo.png": png }

test("a browser gets the web UI without a login, under a CSP that allows only the server's own scripts", async (t) => {
  const app = start(t, built)

  const res = await app.inject("/")

  assert.equal(res.statusCode, 200)
  assert.equal(res.body, html)
  assert.equal(res.headers["content-type"], "text/html; charset=utf-8")
  assert.equal(
    res.headers["content-security-policy"],
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://maps.mxd.codes; " +
      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  )
  assert.equal(res.headers["x-content-type-options"], "nosniff")
  assert.equal(res.headers["referrer-policy"], "no-referrer")
  assert.equal(res.headers["cache-control"], "no-store")
})

test("a browser gets the file compressed the way it accepts, and a q=0 refusal counts", async (t) => {
  const app = start(t, built)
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
  const app = start(t, built)

  const res = await app.inject({ url: "/logo.png", headers: { "accept-encoding": "br" } })

  assert.equal(res.headers["content-encoding"], undefined)
  assert.equal(res.headers["content-type"], "image/png")
  assert.deepEqual(res.rawPayload, png)
})

test("only the files of the build are served, so no path reaches anything else on the disk", async (t) => {
  const app = start(t, built)

  for (const url of ["/index.html", "/assets/../index.html", "/assets/missing.js", "/settings", "/assets/"]) {
    const res = await app.inject(url)
    assert.notEqual(res.statusCode, 200, url)
    assert.equal(res.headers["content-type"], "application/problem+json; charset=utf-8", url)
  }
})

test("a build file of an unknown type stops the start instead of going out with a guessed type", (t) => {
  const dir = webDir(t, { "index.html": html, "notes.txt": "hello" })

  assert.throws(() => loadWeb(dir), /unknown type: notes\.txt/)
})

test("without a built web UI the server still answers the API", async (t) => {
  assert.equal(loadWeb(webDir(t, { "assets/index-abc.js": script })), undefined)
  const app = start(t, {})

  assert.equal((await app.inject("/")).headers["content-type"], "application/problem+json; charset=utf-8")
  assert.equal((await app.inject("/health")).statusCode, 200)
})

test("the web UI's colours and sizes are the ones in packages/shared", () => {
  assert.equal(readFileSync(TOKENS_FILE, "utf8"), tokensCss(), "run npm run tokens")
})

test("the web UI shows the app's logo", () => {
  const logo = (path: string) => readFileSync(new URL(path, import.meta.url))
  assert.deepEqual(logo("../web/public/logo.svg"), logo("../../../packages/shared/logo/logo.svg"))
})

test("the browser cuts trips by the app's own rule, a byte copy because the image build sees only apps/server", () => {
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8")
  assert.equal(
    source("../web/src/history/trips.ts"),
    source("../../../packages/shared/src/trips.ts"),
    "copy packages/shared/src/trips.ts to web/src/history/trips.ts"
  )
})
