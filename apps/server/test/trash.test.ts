import assert from "node:assert/strict"
import { test } from "node:test"
import { countRead, countSessionRead, countUpload } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { anna, start } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const DAY_MS = 86_400_000
const dateAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString().slice(0, 10)

function browser(server: Server, session = server.session) {
  const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
    server.app.inject({ method, url, payload, cookies: { "__Host-session": session } })
  return {
    list: () => call("GET", "/api/trash"),
    move: (from: string, to: string, points = 12) => call("POST", "/api/trash", { from, to, points }),
    restore: (id: string) => call("DELETE", `/api/trash/${id}`),
    empty: (password = anna.password) => call("POST", "/api/trash/empty", { password })
  }
}

function phone(server: Server, token = server.token) {
  const headers = { authorization: `Bearer ${token}` }
  return {
    list: () => server.app.inject({ url: "/v1/trash", headers }),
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

test("a trashed range is listed for 30 days and restoring it shows its points again", async (t) => {
  const server = await start(t)
  const trash = browser(server)

  const moved = await trash.move(dateAgo(3), dateAgo(1), 1234)
  const listed = (await trash.list()).json()

  assert.equal(moved.statusCode, 201)
  const entry = moved.json()
  assert.deepEqual([entry.from, entry.to, entry.points], [dateAgo(3), dateAgo(1), 1234])
  assert.equal(Date.parse(entry.purgeAt) - Date.parse(entry.trashedAt), 30 * DAY_MS)
  assert.deepEqual(listed, [entry])
  assert.deepEqual((await phone(server).list()).json(), {
    trash: [
      {
        id: entry.id,
        from: dateAgo(3),
        to: dateAgo(1),
        trashedAt: Math.floor(Date.parse(entry.trashedAt) / 1000),
        due: false
      }
    ]
  })
  assert.equal((await trash.restore(entry.id)).statusCode, 204)
  assert.deepEqual((await trash.list()).json(), [])
  assert.equal((await trash.restore(entry.id)).statusCode, 404)
})

test("only real dates from 2000 to tomorrow, in order and at most 400 days apart, go into the trash", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const tomorrow = dateAgo(-1)

  assert.equal((await trash.move("2000-01-01", "2000-01-01")).statusCode, 201)
  assert.equal((await trash.move(tomorrow, tomorrow)).statusCode, 201)
  for (const [from, to] of [
    ["1999-12-31", "2000-01-01"],
    [dateAgo(1), dateAgo(2)],
    [dateAgo(-2), dateAgo(-2)],
    ["2026-02-30", "2026-03-01"],
    ["2026-13-01", "2026-13-02"],
    [dateAgo(400), dateAgo(0)]
  ]) {
    assert.equal((await trash.move(from, to)).statusCode, 400, `${from} to ${to}`)
  }
})

test("emptying asks the password, since it can't be undone, and then nothing can be restored", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const { id } = (await trash.move(dateAgo(1), dateAgo(1))).json()

  assert.equal((await trash.empty(loginKey("a wrong guess"))).statusCode, 403)
  assert.equal((await phone(server).list()).json().trash[0].due, false)
  assert.equal((await trash.empty()).statusCode, 204)

  assert.equal((await phone(server).list()).json().trash[0].due, true)
  assert.equal((await trash.restore(id)).statusCode, 409)
})

test("only the recording phone removes an entry, and only once it is due, so its points never show again early", async (t) => {
  const server = await start(t)
  const { id } = (await browser(server).move(dateAgo(1), dateAgo(1))).json()
  const other = phone(server, await server.pairPhone("Tablet"))

  assert.equal((await phone(server).purge(id)).statusCode, 409)
  await browser(server).empty()
  assert.equal((await other.purge(id)).statusCode, 403)
  assert.deepEqual((await other.list()).json().trash.length, 1, "every phone of the account hides the points")

  assert.equal((await phone(server).purge(id)).statusCode, 204)
  assert.deepEqual((await browser(server).list()).json(), [])
  assert.equal((await phone(server).purge(id)).statusCode, 404)
})

test("another user sees, restores and empties none of it, not even an admin", async (t) => {
  const server = await start(t)
  const annas = (await browser(server).move("2020-01-01", "2020-01-01")).json()
  const benSession = await inviteBen(server)
  const ben = browser(server, benSession)

  assert.deepEqual((await ben.list()).json(), [])
  assert.equal((await ben.restore(annas.id)).statusCode, 404)
  assert.equal((await ben.empty(loginKey("ben's long password"))).statusCode, 204)
  assert.equal((await phone(server).list()).json().trash[0].due, false)
})

test("the trash counts against the browser's and the phone's limits, and emptying against the login limit", async (t) => {
  const server = await start(t)
  const trash = browser(server)
  const { rows } = await server.superuser.query("select id from users")
  const { rows: devices } = await server.superuser.query("select id from devices")
  for (const count of [
    () => countSessionRead(server.pool, rows[0].id),
    () => countRead(server.pool, devices[0].id),
    () => countUpload(server.pool, devices[0].id)
  ]) {
    await assert.rejects(async () => {
      for (;;) await count()
    })
  }
  for (let i = 0; i < 10; i++) assert.equal((await trash.empty(loginKey(`guess ${i}`))).statusCode, 403)

  assert.equal((await trash.list()).statusCode, 429)
  assert.equal((await trash.move(dateAgo(1), dateAgo(1))).statusCode, 429)
  assert.equal((await trash.restore(crypto.randomUUID())).statusCode, 429)
  assert.equal((await trash.empty()).statusCode, 429)
  assert.equal((await phone(server).list()).statusCode, 429)
  assert.equal((await phone(server).purge(crypto.randomUUID())).statusCode, 429)
})
