import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { test } from "node:test"
import { countUpload } from "../src/limits.ts"
import { deleteRequest, keyPair, makeBlock, signed, start, TODAY, waitingFor } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const as = (token: string) => ({ authorization: `Bearer ${token}` })
const FIRST_DAY = Date.UTC(2000, 0, 1) / 86_400_000
const now = () => Math.floor(Date.now() / 1000)

const send = (server: Server, request: string, token = server.token) =>
  server.app.inject({ method: "POST", url: "/v1/deletions", headers: as(token), payload: { request } })

const remove = (server: Server, from: number, to: number) => send(server, deleteRequest(server.phone, from, to))

/** A day's key copies and one block, as the recording phone uploads them. */
async function fill(server: Server, day: number, sealed = now()) {
  const key = randomBytes(16).toString("base64")
  await server.send({ keyCopies: server.copies(key, day) })
  const block = makeBlock(server.phone, { day, key, sealed })
  assert.deepEqual(await server.results([block]), ["stored"])
  return { key, block }
}

const rows = async (server: Server, table: string) =>
  (await server.superuser.query<{ day: number }>(`select day from ${table} order by day`)).rows.map((row) => row.day)

test("the recording phone deletes whole days: blocks, key copies and adoptions of that range, nothing else", async (t) => {
  const server = await start(t)
  for (const day of [TODAY - 3, TODAY - 2, TODAY - 1, TODAY]) await fill(server, day)
  await server.superuser.query(
    `insert into adoptions (user_id, household_id, day, adoption) select user_id, household_id, day, '\\x00' from blocks`
  )

  const res = await remove(server, TODAY - 2, TODAY - 1)

  assert.equal(res.statusCode, 200)
  assert.ok(Math.abs(res.json().deletedAt - now()) <= 2)
  for (const table of ["blocks", "adoptions"]) assert.deepEqual(await rows(server, table), [TODAY - 3, TODAY])
  assert.deepEqual(await rows(server, "key_copies"), [TODAY - 3, TODAY - 3, TODAY, TODAY])
  assert.deepEqual(await rows(server, "replaced_hashes"), [TODAY - 2, TODAY - 1])
})

test("a month key keeps its copies while another day still uses it, and loses them with its last block", async (t) => {
  const server = await start(t)
  const first = Date.UTC(2026, 0, 1) / 86_400_000
  const later = first + 27
  const { key } = await fill(server, first)
  assert.deepEqual(await server.results([makeBlock(server.phone, { day: later, key })]), ["stored"])

  assert.equal((await remove(server, first, first)).statusCode, 200)
  assert.deepEqual(await rows(server, "key_copies"), [first, first], "the 28th still needs the key")
  assert.equal((await remove(server, later, later)).statusCode, 200)
  assert.deepEqual(await rows(server, "key_copies"), [], "its last block went, so nothing needs the key any more")
})

test("a deleted day stays deleted, whatever the phone's clock says, and takes new points right after", async (t) => {
  const server = await start(t)
  // Sealed by a phone whose clock runs ahead of the server.
  const { key, block } = await fill(server, TODAY, now() + 30)
  // Sealed by a phone that was offline when the day was deleted.
  const offline = makeBlock(server.phone, { key, first: 2, sealed: now() - 60 })

  const { deletedAt } = (await remove(server, TODAY, TODAY)).json()

  // The copies went with the day, so the phone sends them again for anything new.
  await server.send({ keyCopies: server.copies(key) })
  assert.deepEqual(await server.results([block, offline]), ["already_stored", "deleted"])
  // A phone whose clock is behind seals at the answer's time at the earliest.
  assert.deepEqual(await server.results([makeBlock(server.phone, { key, first: 3, sealed: deletedAt })]), ["stored"])

  // Deleting the day again moves the line: what was sealed in between is gone, and stays gone.
  await server.superuser.query("update deletions set deleted_at = now() - interval '1 hour'")
  const pending = makeBlock(server.phone, { key, first: 4, sealed: now() - 60 })
  assert.equal((await remove(server, TODAY, TODAY)).statusCode, 200)
  await server.send({ keyCopies: server.copies(key) })
  assert.deepEqual(await server.results([pending]), ["deleted"])
  assert.deepEqual(await rows(server, "blocks"), [])
})

test("all history is any range around 2000 to tomorrow, so the phone needs no dates for it", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)

  assert.equal((await remove(server, TODAY, TODAY - 1)).statusCode, 400)
  assert.deepEqual(await rows(server, "blocks"), [TODAY])

  assert.equal((await remove(server, 0, 2 ** 31 - 1)).statusCode, 200)
  assert.deepEqual(await rows(server, "blocks"), [])
  assert.equal((await server.superuser.query("select 1 from deletions")).rowCount, TODAY + 2 - FIRST_DAY)
})

test("the token alone deletes nothing: the request must be signed by the recording phone, fresh and exact", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)
  const { phone } = server
  const status = async (request: string) => (await send(server, request)).statusCode

  assert.equal(await status(deleteRequest(phone, TODAY, TODAY, {}, keyPair().privateKey)), 400)
  assert.equal(await status(deleteRequest(phone, TODAY, TODAY, {}, phone.rootKey)), 400)
  assert.equal(
    await status(signed("colota/read/v1", [Buffer.from(JSON.stringify({ v: 1 }))], phone.signKey).toString("base64")),
    400
  )
  assert.equal(await status(deleteRequest(phone, TODAY, TODAY, { account: phone.card.device })), 400)
  assert.equal(await status(deleteRequest(phone, TODAY, TODAY, { device: phone.card.account })), 400)
  assert.equal(await status(deleteRequest(phone, TODAY, TODAY, { until: now() - 1 })), 400)
  assert.equal(await status(deleteRequest(phone, TODAY, TODAY, { until: now() + 7200 })), 400)
  assert.equal(await status(deleteRequest(phone, TODAY, TODAY, { all: true })), 400)
  // Whole days only: half of one would round away silently.
  assert.equal(await status(deleteRequest(phone, TODAY - 0.5, TODAY)), 400)
  const unknown = await server.app.inject({
    method: "POST",
    url: "/v1/deletions",
    headers: as(server.token),
    payload: { request: deleteRequest(phone, TODAY, TODAY), all: true }
  })
  assert.equal(unknown.statusCode, 400)

  assert.deepEqual(await rows(server, "blocks"), [TODAY])
})

test("another phone of the account can't use the recording phone's request", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)
  const other = await server.pairPhone("Other phone")

  assert.equal((await send(server, deleteRequest(server.phone, TODAY, TODAY), other)).statusCode, 403)
  assert.deepEqual(await rows(server, "blocks"), [TODAY])
})

test("another person in the household keeps their days", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)
  const ben = randomUUID()
  for (const sql of [
    "insert into users select $1, household_id, 'Ben', 'ben@example.com', password_hash, 'user' from users",
    `insert into blocks select $1, household_id, day, device_identity, generation, series, first, last, summary,
       key_id, '\\x01', block from blocks`,
    "insert into key_copies select $1, household_id, key_id, reader, day, generation, copy from key_copies",
    "insert into adoptions select $1, household_id, day, '\\x00' from blocks where user_id = $1"
  ]) {
    await server.superuser.query(sql, [ben])
  }

  assert.equal((await remove(server, 0, 2 ** 31 - 1)).statusCode, 200)

  const left = async (table: string) =>
    (await server.superuser.query(`select 1 from ${table} where user_id = $1`, [ben])).rowCount
  assert.deepEqual([await left("blocks"), await left("key_copies"), await left("adoptions")], [1, 2, 1])
})

test("a delete waits for an upload that holds the account, so it never misses a block stored meanwhile", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)
  const holder = await server.superuser.connect()

  await holder.query("begin")
  await holder.query("select 1 from account_keys for update")
  const deleted = remove(server, TODAY, TODAY)
  await waitingFor(server.superuser, "%for key share of d%")
  await holder.query("commit")
  holder.release()

  assert.equal((await deleted).statusCode, 200)
})

test("a delete counts against the device's upload limit before any work", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)
  const { rows: devices } = await server.superuser.query("select id from devices where name = 'Pixel 7'")
  await assert.rejects(async () => {
    for (;;) await countUpload(server.pool, devices[0].id)
  })

  assert.equal((await remove(server, TODAY, TODAY)).statusCode, 429)
  assert.deepEqual(await rows(server, "blocks"), [TODAY])
})
