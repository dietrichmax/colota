import assert from "node:assert/strict"
import { test } from "node:test"
import { countImportUpload } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { anna, makeBlock, type Phone, start, TODAY, waitingFor } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

function browser(server: Server, session = server.session) {
  const call = (url: string, payload: object) =>
    server.app.inject({ method: "POST", url, payload, cookies: { "__Host-session": session } })
  return {
    create: (password = anna.password) => call("/api/imports", { password }),
    upload: (token: string, blocks: Buffer[]) =>
      call("/api/imports/batches", { token, blocks: blocks.map((block) => block.toString("base64")) })
  }
}

async function newImport(server: Server, session = server.session): Promise<Phone & { token: string }> {
  const res = await browser(server, session).create()
  assert.equal(res.statusCode, 201, res.body)
  return { ...server.phone, device: res.json().id, token: res.json().token }
}

const results = (res: { json: () => { blocks: { result: string }[] } }) =>
  res.json().blocks.map((block) => block.result)

test("an import's blocks are stored under its own ID, beside the phone's own blocks of the same day", async (t) => {
  const server = await start(t)
  const imported = await newImport(server)

  const res = await browser(server).upload(imported.token, [makeBlock(imported, { kind: "day", last: 40 })])
  assert.equal(res.statusCode, 200, res.body)
  assert.deepEqual(results(res), ["stored"])
  assert.deepEqual(await server.results([makeBlock(server.phone, { last: 3 })]), ["stored"])

  const { rows } = await server.superuser.query("select device_identity from blocks order by last desc")
  assert.deepEqual(
    rows.map((row) => row.device_identity.toString("base64")),
    [imported.device, server.phone.device]
  )
})

for (const [ending, first] of [
  ["a sign-out", "delete from sessions"],
  ["an email change", "update users set email = 'anna@mail.example.org'"]
]) {
  test(`${ending} while an import opens answers 401, so the browser asks to sign in`, async (t) => {
    const server = await start(t)
    const change = await server.superuser.connect()
    await change.query("begin")
    await change.query(first)

    const opening = browser(server).create()
    await waitingFor(server.superuser, "%")
    await change.query("delete from sessions")
    await change.query("commit")
    change.release()

    assert.equal((await opening).statusCode, 401)
  })
}

test("an import writes only under its own ID, and the phone never under the import's", async (t) => {
  const server = await start(t)
  const imported = await newImport(server)

  assert.deepEqual(results(await browser(server).upload(imported.token, [makeBlock(server.phone)])), ["invalid"])
  assert.deepEqual(await server.results([makeBlock(imported)]), ["invalid"])
})

test("a day the storage has no room for leaves no summary behind, which a year would count again after Continue", async (t) => {
  const server = await start(t, { COLOTA_USER_STORAGE_MB: "1" })
  const imported = await newImport(server)
  const summarySeries = Buffer.alloc(16, 1).toString("base64")
  const batch = [
    makeBlock(imported, { kind: "day", size: 600 * 1024 }),
    makeBlock(imported, { kind: "summary", series: summarySeries }),
    makeBlock(imported, { kind: "day", day: TODAY - 1, size: 600 * 1024 }),
    makeBlock(imported, { kind: "summary", day: TODAY - 1, series: summarySeries })
  ]

  const refused = await browser(server).upload(imported.token, batch)

  assert.deepEqual(results(refused), Array(4).fill("over_quota"))
  assert.equal((await server.superuser.query("select 1 from blocks")).rowCount, 0)
  assert.deepEqual(results(await browser(server).upload(imported.token, batch.slice(0, 2))), ["stored", "stored"])
})

test("starting an import asks the password, since the blocks outlive a stolen session", async (t) => {
  const server = await start(t)

  assert.equal((await browser(server).create(loginKey("wrong horse"))).statusCode, 403)
  assert.equal((await server.superuser.query("select 1 from imports")).rowCount, 0)
})

test("an account without keys has nothing an import could be read with", async (t) => {
  const server = await start(t)
  await server.superuser.query("delete from account_keys")

  assert.equal((await browser(server).create()).statusCode, 404)
})

test("a session cookie alone can't write under an import, whose ID every block shows", async (t) => {
  const server = await start(t)
  const imported = await newImport(server)

  assert.equal((await browser(server).upload(imported.device, [makeBlock(imported)])).statusCode, 404)
  assert.equal((await server.superuser.query("select 1 from blocks")).rowCount, 0)
})

test("only the session that started an import uploads to it, and signing out ends it", async (t) => {
  const server = await start(t)
  const imported = await newImport(server)
  const login = await server.app.inject({ method: "POST", url: "/api/login", payload: anna })
  const other = login.cookies.find((cookie) => cookie.name === "__Host-session")!.value

  assert.equal((await browser(server, other).upload(imported.token, [makeBlock(imported)])).statusCode, 404)

  await server.app.inject({ method: "POST", url: "/api/logout", cookies: { "__Host-session": server.session } })
  assert.equal((await server.superuser.query("select 1 from imports")).rowCount, 0)
})

test("starting and uploading an import answer 429 at their limits", async (t) => {
  const server = await start(t)
  const imported = await newImport(server)
  const { rows } = await server.superuser.query("select id from users")
  await assert.rejects(async () => {
    for (;;) await countImportUpload(server.pool, rows[0].id)
  })
  for (let i = 0; i < 10; i++) assert.equal((await browser(server).create(loginKey(`guess ${i}`))).statusCode, 403)

  assert.equal((await browser(server).upload(imported.token, [])).statusCode, 429)
  assert.equal((await browser(server).create()).statusCode, 429)
})
