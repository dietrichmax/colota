import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { restoreBackup } from "../src/backups/restoreBackup.ts"
import { writeBackup } from "../src/backups/writeBackup.ts"
import { countRead, countSessionRead, countUpload } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { anna, start } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const DAY_MS = 86_400_000
/** What the server gets: an IV, JSON padded to `kib` and a tag, which it can't read. */
const sealedOf = (kib = 1) => randomBytes(kib * 1024 + 28).toString("base64")

function browser(server: Server, session = server.session) {
  const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
    server.app.inject({ method, url, payload, cookies: { "__Host-session": session } })
  return {
    list: () => call("GET", "/api/trash"),
    move: (id: string = randomUUID(), sealed = sealedOf()) => call("POST", "/api/trash", { id, sealed }),
    restore: (id: string) => call("DELETE", `/api/trash/${id}`),
    empty: (password = anna.password) => call("POST", "/api/trash/empty", { password })
  }
}

function phone(server: Server, token = server.token) {
  const headers = { authorization: `Bearer ${token}` }
  return {
    list: (tag?: string) =>
      server.app.inject({ url: "/v1/trash", headers: { ...headers, ...(tag && { "if-none-match": tag }) } }),
    move: (id: string = randomUUID(), sealed = sealedOf()) =>
      server.app.inject({ method: "POST", url: "/v1/trash", headers, payload: { id, sealed } }),
    purge: (id: string) => server.app.inject({ method: "DELETE", url: `/v1/trash/${id}`, headers })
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
    payload: {
      token: link.json().token,
      name: "Ben",
      email: "ben@example.com",
      password: loginKey("ben's long password")
    }
  })
  return accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value
}

test("an entry is listed for 30 days and restoring it shows its points again", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const [id, sealed] = [randomUUID(), sealedOf()]

  const moved = await trash.move(id, sealed)
  const listed = (await trash.list()).json()

  assert.equal(moved.statusCode, 201)
  const entry = moved.json()
  assert.deepEqual([entry.id, entry.sealed], [id, sealed])
  assert.equal(Date.parse(entry.purgeAt) - Date.parse(entry.trashedAt), 30 * DAY_MS)
  assert.deepEqual(listed, [entry])
  assert.deepEqual((await phone(server).list()).json(), {
    trash: [{ id, sealed, trashedAt: Math.floor(Date.parse(entry.trashedAt) / 1000), due: false }]
  })
  assert.equal((await trash.restore(entry.id)).statusCode, 204)
  assert.deepEqual((await trash.list()).json(), [])
  assert.equal((await trash.restore(entry.id)).statusCode, 404)
})

test("a second try with the same ID gets the first one's entry, so a lost answer adds no second one to restore", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const id = randomUUID()

  const first = await trash.move(id)
  const second = await trash.move(id)

  assert.equal(second.statusCode, 201)
  assert.deepEqual(second.json(), first.json())
  assert.deepEqual((await trash.list()).json(), [first.json()])
})

test("the newest entry is listed first, as the Trash page shows them", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const ids = [(await trash.move()).json().id, (await trash.move()).json().id]

  assert.deepEqual(
    (await trash.list()).json().map((entry: { id: string }) => entry.id),
    ids.toReversed()
  )
})

test("only a lowercase ID and JSON padded to 1, 2, 4, 8 or 16 KiB go into the trash", async (t) => {
  const server = await start(t)
  const trash = browser(server)

  for (const kib of [1, 2, 4, 8, 16]) assert.equal((await trash.move(randomUUID(), sealedOf(kib))).statusCode, 201)
  for (const [id, sealed] of [
    [randomUUID().toUpperCase(), sealedOf()],
    ["", sealedOf()],
    [randomUUID(), sealedOf(3)],
    [randomUUID(), sealedOf(32)],
    [randomUUID(), randomBytes(100).toString("base64")],
    [randomUUID(), "no base64"]
  ]) {
    assert.equal((await trash.move(id, sealed)).statusCode, 400, `${id} with ${sealed.length} characters`)
  }
})

test("the trash takes 1000 entries, and a try that got lost still finds its own", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const id = (await trash.move()).json().id
  await server.superuser.query(
    `insert into trash (id, user_id, household_id, sealed, purge_at)
     select gen_random_uuid(), user_id, household_id, sealed, purge_at from trash, generate_series(1, 999)`
  )

  assert.equal((await trash.move()).statusCode, 409)
  assert.equal((await phone(server).move()).statusCode, 409)
  assert.equal((await trash.move(id)).statusCode, 201)
})

test("the trash takes 8 MiB, so a phone can read its list in one answer", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const { list, move } = phone(server)
  await trash.move(randomUUID(), sealedOf(16))
  // 511 entries of 16 KiB are 2076 bytes short of 8 MiB.
  await server.superuser.query(
    `insert into trash (id, user_id, household_id, sealed, purge_at)
     select gen_random_uuid(), user_id, household_id, sealed, purge_at from trash, generate_series(1, 510)`
  )

  assert.equal((await trash.move(randomUUID(), sealedOf(4))).statusCode, 409)
  assert.equal((await move(randomUUID(), sealedOf(4))).statusCode, 409)
  assert.equal((await trash.move(randomUUID(), sealedOf(2))).statusCode, 201)
  assert.equal((await trash.move()).statusCode, 409)
  // ColotaApi.MAX_ANSWER_BYTES in the app.
  assert.ok((await list()).body.length < 12 * 1024 * 1024)
})

test("a phone that has the trash gets 304 until an entry comes, goes or falls due", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const { list } = phone(server)
  const tags = [String((await list()).headers.etag)]

  const change = async (made: Promise<{ statusCode: number }>) => {
    assert.ok((await made).statusCode < 300)
    const changed = await list(tags.at(-1))
    assert.equal(changed.statusCode, 200)
    tags.push(String(changed.headers.etag))
    const known = await list(tags.at(-1))
    assert.deepEqual([known.statusCode, known.body], [304, ""])
  }
  const id = randomUUID()
  await change(trash.move(id))
  await change(trash.move())
  await change(trash.restore(id))
  await change(trash.empty())
  assert.equal(new Set(tags).size, 5)
})

test("emptying asks the password, since it can't be undone, and then nothing can be restored", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const { id } = (await trash.move()).json()

  assert.equal((await trash.empty(loginKey("a wrong guess"))).statusCode, 403)
  assert.equal((await phone(server).list()).json().trash[0].due, false)
  assert.equal((await trash.empty()).statusCode, 204)

  assert.equal((await phone(server).list()).json().trash[0].due, true)
  assert.equal((await trash.restore(id)).statusCode, 409)
})

test("only the recording phone removes an entry, and only once it is due, so its points never show again early", async (t) => {
  const server = await start(t)
  const { id } = (await browser(server).move()).json()
  const other = phone(server, await server.pairPhone("Tablet"))

  assert.equal((await phone(server).purge(id)).statusCode, 409)
  await browser(server).empty()
  assert.equal((await other.purge(id)).statusCode, 403)
  assert.deepEqual((await other.list()).json().trash.length, 1, "every phone of the account hides the points")

  assert.equal((await phone(server).purge(id)).statusCode, 204)
  assert.deepEqual((await browser(server).list()).json(), [])
  assert.equal((await phone(server).purge(id)).statusCode, 404)
})

test("what the recording phone deletes is listed and restored in the browser, and a second try adds nothing", async (t) => {
  const server = await start(t)
  const [id, sealed] = [randomUUID(), sealedOf()]

  assert.equal((await phone(server).move(id, sealed)).statusCode, 204)
  assert.equal((await phone(server).move(id, sealed)).statusCode, 204)

  const listed = (await browser(server).list()).json()
  assert.deepEqual(
    listed.map((entry: { id: string; sealed: string }) => [entry.id, entry.sealed]),
    [[id, sealed]]
  )
  assert.equal((await browser(server).restore(id)).statusCode, 204)
  assert.deepEqual((await phone(server).list()).json().trash, [])
})

test("only the recording phone fills the trash, and only with an entry the browser could have stored", async (t) => {
  const server = await start(t)
  const other = phone(server, await server.pairPhone("Tablet"))

  assert.equal((await other.move()).statusCode, 403)
  assert.equal((await phone(server).move(randomUUID(), sealedOf(3))).statusCode, 400)
  assert.deepEqual((await browser(server).list()).json(), [])
})

test("another user sees, restores and empties none of it, not even an admin", async (t) => {
  const server = await start(t)
  const annas = (await browser(server).move()).json()
  const benSession = await inviteBen(server)
  const ben = browser(server, benSession)

  assert.deepEqual((await ben.list()).json(), [])
  assert.equal((await ben.restore(annas.id)).statusCode, 404)
  assert.equal((await ben.move(annas.id)).statusCode, 409, "nor does her ID give him her entry")
  assert.equal((await ben.empty(loginKey("ben's long password"))).statusCode, 204)
  assert.equal((await phone(server).list()).json().trash[0].due, false)
})

test("the trash counts against the browser's and the phone's limits, and emptying against the login limit", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const { rows } = await server.superuser.query("select id from users")
  const { rows: devices } = await server.superuser.query("select id from devices")
  const useUp = (count: () => Promise<unknown>) =>
    assert.rejects(async () => {
      for (;;) await count()
    })
  await useUp(() => countUpload(server.pool, devices[0].id))
  assert.equal((await phone(server).move()).statusCode, 429)
  assert.equal((await phone(server).purge(randomUUID())).statusCode, 429)
  assert.equal((await phone(server).list()).statusCode, 200, "a phone that used up its uploads still hides")

  await useUp(() => countSessionRead(server.pool, rows[0].id))
  await useUp(() => countRead(server.pool, devices[0].id))
  for (let i = 0; i < 10; i++) assert.equal((await trash.empty(loginKey(`guess ${i}`))).statusCode, 403)

  assert.equal((await trash.list()).statusCode, 429)
  assert.equal((await trash.move()).statusCode, 429)
  assert.equal((await trash.restore(crypto.randomUUID())).statusCode, 429)
  assert.equal((await trash.empty()).statusCode, 429)
  assert.equal((await phone(server).list()).statusCode, 429)
})

test("a restore empties the trash, so an entry its user restored since the backup can't delete its points on the phone", async (t) => {
  const server = await start(t)
  const dir = await mkdtemp(join(tmpdir(), "colota-trash-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const [restored, waiting] = [randomUUID(), randomUUID()]
  for (const id of [restored, waiting]) assert.equal((await browser(server).move(id)).statusCode, 201)
  const file = await writeBackup(server.pool, dir, "by-hand")
  assert.equal((await browser(server).restore(restored)).statusCode, 204)

  await restoreBackup(server.pool, file)

  // The phone shows the points of an entry the server no longer lists, so the trashed points show again.
  assert.deepEqual((await phone(server).list()).json(), { trash: [] })
  assert.deepEqual((await browser(server).list()).json(), [])
})
