import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test } from "node:test"
import { deleteExpiredSeeds } from "../src/accounts/expiredSeeds.ts"
import { inScope } from "../src/db/database.ts"
import { countRead, countSessionRead, countUnlockPoll, countUpload } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { start, waitingFor } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const sealedAnswer = () => randomBytes(60).toString("base64")

function browser(server: Server, session = server.session) {
  const cookies = { "__Host-session": session }
  return {
    open: () => server.app.inject({ method: "POST", url: "/api/unlock-request", payload: {}, cookies }),
    poll: (id: string) => server.app.inject({ url: `/api/unlock-request/${id}`, cookies })
  }
}

function phone(server: Server, token = server.token) {
  const headers = { authorization: `Bearer ${token}` }
  return {
    read: (id: string) => server.app.inject({ url: `/v1/unlock-requests/${id}`, headers }),
    answer: (id: string, sealed = sealedAnswer(), more = {}) =>
      server.app.inject({ method: "POST", url: `/v1/unlock-requests/${id}`, headers, payload: { sealed, ...more } })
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
    payload: { token: link.json().token, name: "Ben", email: "ben@example.com", password: loginKey("ben's password") }
  })
  return accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value
}

test("a phone of the same user answers once, and the browser takes the answer once", async (t) => {
  const server = await start(t)
  const sealed = sealedAnswer()

  await server.superuser.query("update sessions set label = 'Firefox on Linux'")
  const opened = await browser(server).open()
  assert.equal(opened.statusCode, 201)
  const { id } = opened.json()
  const { rows } = await server.superuser.query(
    "select extract(epoch from expires_at - now())::int as seconds from unlock_requests"
  )
  assert.ok(rows[0].seconds > 115 && rows[0].seconds <= 120, `${rows[0].seconds} seconds`)
  assert.equal((await browser(server).poll(id)).statusCode, 204, "waiting for the phone")

  const read = await phone(server).read(id)
  assert.equal(read.statusCode, 200)
  assert.deepEqual(
    read.json(),
    { browser: "Firefox on Linux" },
    "the phone names the browser before it asks to confirm"
  )
  assert.equal((await phone(server).answer(id, sealed)).statusCode, 204)
  assert.equal((await phone(server).answer(id)).statusCode, 404, "an answer can't be replaced")
  assert.equal((await phone(server).read(id)).statusCode, 404)

  const taken = await browser(server).poll(id)
  assert.deepEqual(taken.json(), { sealed })
  assert.equal((await browser(server).poll(id)).statusCode, 404, "a second read gets nothing")
})

for (const [ending, first] of [
  ["a sign-out", "delete from sessions"],
  ["an email change", "update users set email = 'anna@mail.example.org'"]
]) {
  test(`${ending} while a code opens answers 401, so the browser asks to sign in`, async (t) => {
    const server = await start(t)
    const change = await server.superuser.connect()
    await change.query("begin")
    await change.query(first)

    const opening = browser(server).open()
    await waitingFor(server.superuser, "%")
    await change.query("delete from sessions")
    await change.query("commit")
    change.release()

    assert.equal((await opening).statusCode, 401)
  })
}

test("a code shown to another user's session can't be read or answered, so a scanned stranger's code unlocks nothing", async (t) => {
  const server = await start(t)
  const ben = browser(server, await inviteBen(server))
  const { id } = (await ben.open()).json()

  assert.equal((await phone(server).read(id)).statusCode, 404)
  assert.equal((await phone(server).answer(id)).statusCode, 404)
  assert.equal((await ben.poll(id)).statusCode, 204)
})

test("only the newest code of a session works, and none after it expires or the session ends", async (t) => {
  const server = await start(t)
  const first = (await browser(server).open()).json().id
  const second = (await browser(server).open()).json().id
  assert.notEqual(first, second)
  assert.equal((await phone(server).read(first)).statusCode, 404)
  assert.equal((await phone(server).read(second)).statusCode, 200)

  await server.superuser.query("update unlock_requests set expires_at = now() - interval '1 second'")
  assert.equal((await phone(server).answer(second)).statusCode, 404)
  assert.equal((await browser(server).poll(second)).statusCode, 404)

  const third = (await browser(server).open()).json().id
  await server.app.inject({ method: "POST", url: "/api/logout", cookies: { "__Host-session": server.session } })
  assert.equal((await phone(server).read(third)).statusCode, 404)
})

test("an answer no browser took is deleted once its code expired, so the sealed key stays in no database copy or backup", async (t) => {
  const server = await start(t)
  const { id } = (await browser(server).open()).json()
  assert.equal((await phone(server).answer(id)).statusCode, 204)
  const stored = async () => (await server.superuser.query("select 1 from unlock_requests")).rowCount

  await deleteExpiredSeeds(server.pool)
  assert.equal(await stored(), 1, "a code that is still good keeps its answer for the browser")

  await server.superuser.query("update unlock_requests set expires_at = now() - interval '1 second'")
  const read = await inScope(server.pool, "expired_sweep", "on", (client) =>
    client.query("select 1 from unlock_requests")
  )
  assert.equal(read.rowCount, 0, "the cleanup deletes the answer without being able to read it")
  await deleteExpiredSeeds(server.pool)
  assert.equal(await stored(), 0)
})

test("only an answer of the exact size is taken, and an unknown field is refused, not dropped", async (t) => {
  const server = await start(t)
  const { id } = (await browser(server).open()).json()
  assert.equal((await phone(server).answer(id, randomBytes(59).toString("base64"))).statusCode, 400)
  assert.equal((await phone(server).answer(id, randomBytes(1176).toString("base64"))).statusCode, 400)
  assert.equal((await phone(server).answer(id, sealedAnswer(), { later: true })).statusCode, 400)
  assert.equal((await phone(server).answer(id)).statusCode, 204)
})

test("a tab whose code another tab of the session replaced gets nothing, so it can't take the other tab's answer", async (t) => {
  const server = await start(t)
  const first = (await browser(server).open()).json().id
  const second = (await browser(server).open()).json().id
  const sealed = sealedAnswer()
  assert.equal((await phone(server).answer(second, sealed)).statusCode, 204)

  assert.equal((await browser(server).poll(first)).statusCode, 404)
  assert.deepEqual((await browser(server).poll(second)).json(), { sealed })
})

test("asking, waiting and answering count against the browser's and the phone's limits", async (t) => {
  const server = await start(t)
  const { id } = (await browser(server).open()).json()
  const { rows } = await server.superuser.query("select id from users")
  const { rows: devices } = await server.superuser.query("select id from devices")
  for (const count of [
    () => countSessionRead(server.pool, rows[0].id),
    () => countUnlockPoll(server.pool, rows[0].id),
    () => countRead(server.pool, devices[0].id),
    () => countUpload(server.pool, devices[0].id)
  ]) {
    await assert.rejects(async () => {
      for (;;) await count()
    })
  }

  assert.equal((await browser(server).open()).statusCode, 429)
  assert.equal((await browser(server).poll(id)).statusCode, 429)
  assert.equal((await phone(server).read(id)).statusCode, 429)
  assert.equal((await phone(server).answer(id)).statusCode, 429)
})
