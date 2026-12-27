import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { countUpload } from "../src/http/limits.ts"
import { hashOf, makeBlock, start, TODAY, waitingFor } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const as = (token: string) => ({ authorization: `Bearer ${token}` })
const FIRST_DAY = Date.UTC(2000, 0, 1) / 86_400_000
const now = () => Math.floor(Date.now() / 1000)

const send = (server: Server, payload: object, token = server.token) =>
  server.app.inject({ method: "POST", url: "/v1/deletions", headers: as(token), payload })

const remove = (server: Server, from: number, to: number) => send(server, { from, to })

/** One block of a day, as the recording phone uploads it. */
async function fill(server: Server, day: number, sealed = now()) {
  const block = makeBlock(server.phone, { day, sealed })
  assert.deepEqual(await server.results([block]), ["stored"])
  return block
}

const daysOf = async (server: Server) =>
  (await server.superuser.query<{ day: number }>("select day from blocks order by day")).rows.map((row) => row.day)

test("the recording phone deletes whole days: the blocks of that range, nothing else", async (t) => {
  const server = await start(t)
  const blocks: Buffer[] = []
  for (const day of [TODAY - 3, TODAY - 2, TODAY - 1, TODAY]) blocks.push(await fill(server, day))

  const res = await remove(server, TODAY - 2, TODAY - 1)

  assert.equal(res.statusCode, 200)
  assert.ok(Math.abs(res.json().deletedAt - now()) <= 2)
  assert.deepEqual(await daysOf(server), [TODAY - 3, TODAY])
  const replaced = await server.superuser.query<{ hash: Buffer }>("select hash from replaced_hashes")
  assert.deepEqual(
    replaced.rows.map((row) => row.hash.toString("hex")).sort(),
    [blocks[1], blocks[2]].map((block) => hashOf(block).toString("hex")).sort()
  )
})

test("a deleted day stays deleted, whatever the phone's clock says, and takes new points right after", async (t) => {
  const server = await start(t)
  // Sealed by a phone whose clock runs ahead of the server.
  const block = await fill(server, TODAY, now() + 30)
  // Sealed by a phone that was offline when the day was deleted.
  const offline = makeBlock(server.phone, { first: 2, sealed: now() - 60 })

  const { deletedAt } = (await remove(server, TODAY, TODAY)).json()

  assert.deepEqual(await server.results([block, offline]), ["already_stored", "deleted"])
  // A phone whose clock is behind seals at the answer's time at the earliest.
  assert.deepEqual(await server.results([makeBlock(server.phone, { first: 3, sealed: deletedAt })]), ["stored"])

  // Deleting the day again moves the line: what was sealed in between is gone, and stays gone.
  await server.superuser.query("update deletions set deleted_at = now() - interval '1 hour'")
  const pending = makeBlock(server.phone, { first: 4, sealed: now() - 60 })
  assert.equal((await remove(server, TODAY, TODAY)).statusCode, 200)
  assert.deepEqual(await server.results([pending]), ["deleted"])
  assert.deepEqual(await daysOf(server), [])
})

test("all history is any range around 2000 to tomorrow, so the phone needs no dates for it", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)

  assert.equal((await remove(server, TODAY, TODAY - 1)).statusCode, 400)
  assert.deepEqual(await daysOf(server), [TODAY])

  assert.equal((await remove(server, 0, 2 ** 31 - 1)).statusCode, 200)
  assert.deepEqual(await daysOf(server), [])
  assert.equal((await server.superuser.query("select 1 from deletions")).rowCount, TODAY + 2 - FIRST_DAY)
})

test("only whole days in range are deleted, and an unknown field is refused, not dropped", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)
  const status = async (payload: object) => (await send(server, payload)).statusCode

  // Half a day would round away silently.
  assert.equal(await status({ from: TODAY - 0.5, to: TODAY }), 400)
  assert.equal(await status({ from: -1, to: TODAY }), 400)
  assert.equal(await status({ from: TODAY }), 400)
  // An app from before the account key, which sent a signed request.
  assert.equal(await status({ request: "AAAA" }), 400)
  assert.equal(await status({ from: TODAY, to: TODAY, all: true }), 400)

  assert.deepEqual(await daysOf(server), [TODAY])
})

test("another phone of the account can't delete", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)
  const other = await server.pairPhone("Other phone")

  assert.equal((await send(server, { from: TODAY, to: TODAY }, other)).statusCode, 403)
  assert.deepEqual(await daysOf(server), [TODAY])
})

test("another person in the household keeps their days", async (t) => {
  const server = await start(t)
  await fill(server, TODAY)
  const ben = randomUUID()
  for (const sql of [
    "insert into users select $1, household_id, 'Ben', 'ben@example.com', password_hash, 'user' from users",
    `insert into blocks select $1, household_id, day, device_identity, series, first, last, summary, '\\x01', block
     from blocks`
  ]) {
    await server.superuser.query(sql, [ben])
  }

  assert.equal((await remove(server, 0, 2 ** 31 - 1)).statusCode, 200)

  const left = await server.superuser.query("select 1 from blocks where user_id = $1", [ben])
  assert.equal(left.rowCount, 1)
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
  assert.deepEqual(await daysOf(server), [TODAY])
})
