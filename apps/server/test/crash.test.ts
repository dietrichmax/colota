import assert from "node:assert/strict"
import { test } from "node:test"
import { anna, hashOf, makeBlock, nextPhone, start, TODAY, waitingFor } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const as = (token: string) => ({ authorization: `Bearer ${token}` })
const base64 = (bytes: Buffer) => bytes.toString("base64")

const stored = async (server: Server) =>
  (await server.superuser.query("select hash, first, last from blocks order by hash")).rows.map(
    (row) => `${base64(row.hash)} ${row.first}-${row.last}`
  )
const replaced = async (server: Server) =>
  (await server.superuser.query("select hash from replaced_hashes order by hash")).rows.map((row) => base64(row.hash))

/**
 * Starts `request` while `lock` holds what `statement` writes, kills its database connection once it waits there and
 * returns its answer. Whatever the request wrote before that statement must be gone.
 */
async function killedAt(
  server: Server,
  lock: string,
  statement: string,
  request: () => Promise<{ statusCode: number }>
) {
  const holder = await server.superuser.connect()
  try {
    await holder.query("begin")
    await holder.query(lock)
    const pending = request()
    await waitingFor(server.superuser, `%${statement}%`)
    await server.superuser.query(
      `select pg_terminate_backend(pid) from pg_stat_activity
       where wait_event_type = 'Lock' and datname = current_database() and query like $1`,
      [`%${statement}%`]
    )
    await holder.query("rollback")
    return (await pending).statusCode
  } finally {
    holder.release()
  }
}

test("a connection lost between the writes of a replace, a switch or a delete leaves no half of it", async (t) => {
  const server = await start(t)
  const singles = [1, 2, 3].map((first) => makeBlock(server.phone, { day: TODAY, first }))
  const yesterday = makeBlock(server.phone, { day: TODAY - 1 })
  assert.deepEqual(await server.results([...singles, yesterday]), ["stored", "stored", "stored", "stored"])

  // The combined block's upload dies after it deleted the single blocks.
  const combined = makeBlock(server.phone, { day: TODAY, first: 1, last: 3, replaces: singles.map(hashOf) })
  const before = await stored(server)
  const combine = () => server.upload({ blocks: [base64(combined)] })
  const lockReplaced = "lock table replaced_hashes in exclusive mode"
  assert.equal(await killedAt(server, lockReplaced, "insert into replaced_hashes", combine), 500)
  assert.deepEqual(await stored(server), before)
  assert.deepEqual(await replaced(server), [])
  assert.deepEqual(await server.results([combined]), ["stored"])
  assert.deepEqual(await server.results(singles), ["already_stored", "already_stored", "already_stored"])

  // The delete dies after it marked the day, before it moved its blocks to the replaced hashes.
  const deleteDay = () =>
    server.app.inject({
      method: "POST",
      url: "/v1/deletions",
      headers: as(server.token),
      payload: { from: TODAY - 1, to: TODAY - 1 }
    })
  const beforeDelete = [await stored(server), await replaced(server)]
  assert.equal(await killedAt(server, lockReplaced, "with gone as", deleteDay), 500)
  assert.deepEqual([await stored(server), await replaced(server)], beforeDelete)
  assert.equal((await server.superuser.query("select 1 from deletions")).rowCount, 0)
  assert.equal((await deleteDay()).statusCode, 200)
  assert.equal((await server.superuser.query("select 1 from blocks where day = $1", [TODAY - 1])).rowCount, 0)

  // The switch dies after it claimed the new phone and moved the recording to it, before the old phone went.
  const next = nextPhone(server.phone)
  const token = await server.pairPhone("New phone")
  const switchPhone = () =>
    server.app.inject({
      method: "POST",
      url: "/v1/account/switch",
      headers: as(token),
      payload: { password: anna.password, device: next.device }
    })
  const lockOld = "select 1 from devices where name = 'Pixel 7' for update"
  assert.equal(await killedAt(server, lockOld, "delete from devices where user_id", switchPhone), 500)
  const state = async () =>
    (
      await server.superuser.query(
        `select encode((select device_identity from account_keys), 'base64') as recording,
           (select identity is not null from devices where name = 'New phone') as claimed,
           (select count(*)::int from devices) as devices`
      )
    ).rows[0]
  assert.deepEqual(await state(), { recording: server.phone.device, claimed: false, devices: 2 })
  assert.equal((await switchPhone()).statusCode, 201)
  assert.deepEqual(await state(), { recording: next.device, claimed: true, devices: 1 })
})
