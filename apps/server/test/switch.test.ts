import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test } from "node:test"
import type { PoolClient } from "pg"
import { readerId } from "../src/keys.ts"
import { countUpload } from "../src/limits.ts"
import {
  keyPair,
  makeAdoption,
  makeBlock,
  makeCopy,
  nextPhone,
  type Phone,
  readerKey,
  signed,
  start,
  TODAY,
  waitingFor
} from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const as = (token: string) => ({ authorization: `Bearer ${token}` })

/** What the old phone recorded: two blocks today and one yesterday, each day with its own key. */
async function record(server: Server) {
  const keys = { [TODAY]: randomBytes(16).toString("base64"), [TODAY - 1]: randomBytes(16).toString("base64") }
  await server.send({ keyCopies: [...server.copies(keys[TODAY], TODAY), ...server.copies(keys[TODAY - 1], TODAY - 1)] })
  await server.send({
    blocks: [
      makeBlock(server.phone, { day: TODAY, key: keys[TODAY], first: 1 }),
      makeBlock(server.phone, { day: TODAY, key: keys[TODAY], first: 2 }),
      makeBlock(server.phone, { day: TODAY - 1, key: keys[TODAY - 1] })
    ]
  })
  return keys
}

/** The adoptions a phone makes from the inventory it read: every stored block, by day and generation. */
async function adoptAll(server: Server, phone: Phone): Promise<Buffer[]> {
  const { rows } = await server.superuser.query<{ day: number; hash: Buffer }>(
    "select day, hash from blocks order by day"
  )
  const days = new Map<number, string[]>()
  for (const row of rows) days.set(row.day, [...(days.get(row.day) ?? []), row.hash.toString("base64")])
  return [...days].map(([day, hashes]) => makeAdoption(phone, day, hashes.sort()))
}

async function newDevice(server: Server, name = "New phone") {
  const token = await server.pairPhone(name)
  const switchTo = (phone: Phone, adoptions: Buffer[], card = phone.cardBytes) =>
    server.app.inject({
      method: "POST",
      url: "/v1/account/switch",
      headers: as(token),
      payload: { card: card.toString("base64"), adoptions: adoptions.map((adoption) => adoption.toString("base64")) }
    })
  return { token, switchTo }
}

test("a new phone with the recovery key takes over: the old phone is gone, the new one records and reads", async (t) => {
  const server = await start(t)
  const old = server.phone
  const keys = await record(server)
  const phone = nextPhone(old)
  const { token, switchTo } = await newDevice(server)
  const adoptions = await adoptAll(server, phone)

  assert.equal((await switchTo(phone, adoptions)).statusCode, 201)

  // A stolen old phone can neither upload nor read, and its copies of the day keys are gone.
  assert.equal((await server.app.inject({ url: "/v1/device", headers: as(server.token) })).statusCode, 401)
  const readers = await server.superuser.query<{ reader: Buffer }>("select reader from key_copies")
  assert.deepEqual(
    readers.rows.map((row) => row.reader),
    [readerId(old.card.recovery), readerId(old.card.recovery)]
  )
  const account = (await server.app.inject({ url: "/v1/account", headers: as(token) })).json()
  assert.equal(account.generation, 2)
  assert.equal(account.cards.length, 2)

  // Its own copy of an old day key, then a new block with a new key.
  const fresh = randomBytes(16).toString("base64")
  const sent = await server.send(
    {
      keyCopies: [
        makeCopy(phone, phone.card.kem, { key: keys[TODAY] }),
        makeCopy(phone, phone.card.kem, { key: fresh }),
        makeCopy(phone, phone.card.recovery, { key: fresh })
      ],
      blocks: [makeBlock(phone, { key: fresh })]
    },
    token
  )
  assert.deepEqual(
    [...sent.keyCopies, ...sent.blocks].map((answer) => answer.result),
    ["stored", "stored", "stored", "stored"]
  )
  // The old phone, and so a thief, holds that day key: the new phone may not seal new points with it.
  assert.deepEqual(await server.results([makeBlock(phone, { key: keys[TODAY], first: 5 })], token), [
    "missing_key_copy"
  ])

  const days = (await server.app.inject({ url: `/v1/days?from=${TODAY - 1}&to=${TODAY}`, headers: as(token) })).json()
  assert.deepEqual(
    days.days.map((day: { adoption: string }) => day.adoption),
    adoptions.map((adoption) => adoption.toString("base64"))
  )
  assert.equal(days.days[1].inventory.length, 3)
  assert.equal(days.days[1].keyCopies.length, 2)
})

test("a resend after a lost answer succeeds, and a second new phone is too late", async (t) => {
  const server = await start(t)
  await record(server)
  const phone = nextPhone(server.phone)
  const first = await newDevice(server)
  const adoptions = await adoptAll(server, phone)
  const late = nextPhone(server.phone)
  const second = await newDevice(server, "Another phone")

  assert.equal((await first.switchTo(phone, adoptions)).statusCode, 201)
  assert.equal((await first.switchTo(phone, adoptions)).statusCode, 200)
  // The phone kept only its card; the history may have grown since.
  assert.equal((await first.switchTo(phone, [])).statusCode, 200)
  assert.equal((await second.switchTo(late, await adoptAll(server, late))).statusCode, 409)
  // Sending the current card doesn't make another phone the recording one.
  assert.equal((await second.switchTo(phone, adoptions)).statusCode, 409)
  assert.equal((await server.superuser.query("select 1 from cards")).rowCount, 2)
})

test("the next switch adopts the blocks of both earlier phones and removes the one before", async (t) => {
  const server = await start(t)
  await record(server)
  const second = nextPhone(server.phone)
  const secondDevice = await newDevice(server)
  await secondDevice.switchTo(second, await adoptAll(server, second))
  const key = randomBytes(16).toString("base64")
  await server.send(
    {
      keyCopies: [makeCopy(second, second.card.kem, { key }), makeCopy(second, second.card.recovery, { key })],
      blocks: [makeBlock(second, { key, first: 1 })]
    },
    secondDevice.token
  )
  const third = nextPhone(second)
  const thirdDevice = await newDevice(server, "Third phone")
  const adoptions = await adoptAll(server, third)

  assert.equal((await thirdDevice.switchTo(third, adoptions)).statusCode, 201)

  const stored = await server.superuser.query<{ adoption: Buffer }>("select adoption from adoptions order by day")
  assert.deepEqual(
    stored.rows.map((row) => row.adoption),
    adoptions
  )
  // Today's adoption covers blocks of both earlier phones.
  const generations = await server.superuser.query(`select distinct generation from blocks where day = ${TODAY}`)
  assert.equal(generations.rowCount, 2)
  const devices = await server.superuser.query("select name from devices order by created_at")
  assert.deepEqual(
    devices.rows.map((row) => row.name),
    ["Third phone"]
  )
})

test("adoptions must name exactly the stored blocks, and a refused switch changes nothing", async (t) => {
  const server = await start(t)
  const keys = await record(server)
  const phone = nextPhone(server.phone)
  const { switchTo } = await newDevice(server)
  const [yesterday, today] = await adoptAll(server, phone)
  const { rows } = await server.superuser.query<{ hash: Buffer }>(`select hash from blocks where day = ${TODAY}`)
  const hashes = rows.map((row) => row.hash.toString("base64")).sort()
  const extra = randomBytes(32).toString("base64")

  // A day left out, a block left out, a block the server doesn't have, a day without blocks.
  assert.equal((await switchTo(phone, [today])).statusCode, 409)
  assert.equal((await switchTo(phone, [yesterday, makeAdoption(phone, TODAY, hashes.slice(1))])).statusCode, 409)
  assert.equal(
    (await switchTo(phone, [yesterday, makeAdoption(phone, TODAY, [...hashes, extra].sort())])).statusCode,
    409
  )
  assert.equal((await switchTo(phone, [yesterday, today, makeAdoption(phone, TODAY - 2, [extra])])).statusCode, 409)

  assert.equal((await server.superuser.query("select generation from account_keys")).rows[0].generation, 1)
  assert.equal((await server.superuser.query("select 1 from adoptions")).rowCount, 0)
  assert.deepEqual(await server.results([makeBlock(server.phone, { key: keys[TODAY], first: 9 })]), ["stored"])
})

test("adoptions are checked like every other signed record", async (t) => {
  const server = await start(t)
  await record(server)
  const phone = nextPhone(server.phone)
  const { switchTo } = await newDevice(server)
  const [yesterday, today] = await adoptAll(server, phone)
  const { rows } = await server.superuser.query<{ hash: Buffer }>(`select hash from blocks where day = ${TODAY}`)
  const hashes = rows.map((row) => row.hash.toString("base64")).sort()
  const status = async (adoption: Buffer) => (await switchTo(phone, [yesterday, adoption])).statusCode

  assert.equal(await status(makeAdoption(phone, TODAY, hashes, server.phone.signKey)), 400)
  assert.equal(await status(makeAdoption(phone, TODAY, [...hashes].reverse())), 400)
  assert.equal(await status(makeAdoption(phone, TODAY, [hashes[0], ...hashes])), 400)
  // Only blocks of earlier generations are adopted, and a number is written one way.
  assert.equal(await status(makeAdoption(phone, TODAY, [])), 400)
  // A bug in the phone, not a changed history: 400 tells it not to read again and retry.
  assert.equal(await status(makeAdoption(phone, TODAY, [...hashes, "not a hash"].sort())), 400)
  assert.equal(
    await status(makeAdoption({ ...phone, card: { ...phone.card, account: server.phone.card.device } }, TODAY, hashes)),
    400
  )
  assert.equal(
    await status(makeAdoption({ ...phone, card: { ...phone.card, device: server.phone.card.device } }, TODAY, hashes)),
    400
  )
  assert.equal(await status(makeAdoption({ ...phone, card: { ...phone.card, generation: 3 } }, TODAY, hashes)), 400)
  assert.equal((await switchTo(phone, [yesterday, today, today])).statusCode, 400)
  assert.equal(await status(today), 201)
})

test("the new card keeps the account's root and recovery keys and brings keys of its own", async (t) => {
  const server = await start(t)
  await record(server)
  const old = server.phone
  const { switchTo } = await newDevice(server)
  const status = async (phone: Phone, adoptions?: Buffer[]) =>
    (await switchTo(phone, adoptions ?? (await adoptAll(server, phone)))).statusCode
  const other = keyPair()

  assert.equal(await status(nextPhone(old, { recovery: readerKey() })), 400)
  assert.equal(await status(nextPhone(old, { account: randomBytes(16).toString("base64") })), 400)
  assert.equal(await status(nextPhone({ ...old, rootKey: other.privateKey }, { root: other.raw })), 400)
  // A found old phone must not come back with keys a thief may know.
  assert.equal(await status(nextPhone(old, { kem: old.card.kem })), 400)
  assert.equal(await status(nextPhone(old, { device: old.card.device })), 400)
  assert.equal(await status({ ...nextPhone(old, { sign: old.card.sign }), signKey: old.signKey }), 400)
  // A gap in the chain of cards, or a step back.
  assert.equal(await status(nextPhone(old, { generation: 3 })), 409)
  assert.equal(await status(nextPhone(old, { generation: 1 })), 409)
  assert.equal((await server.superuser.query("select 1 from cards")).rowCount, 1)
})

test("only a newly paired phone can switch, and only on an account with keys", async (t) => {
  const server = await start(t)
  await record(server)
  const phone = nextPhone(server.phone)
  const switched = await server.app.inject({
    method: "POST",
    url: "/v1/account/switch",
    headers: as(server.token),
    payload: { card: phone.cardBytes.toString("base64"), adoptions: [] }
  })
  assert.equal(switched.statusCode, 403)

  await server.superuser.query("delete from account_keys")
  const { switchTo } = await newDevice(server)
  assert.equal((await switchTo(phone, [])).statusCode, 404)
})

test("a switch counts against the device's upload limit before any work", async (t) => {
  const server = await start(t)
  const { switchTo } = await newDevice(server)
  const { rows } = await server.superuser.query("select id from devices where name = 'New phone'")
  await assert.rejects(async () => {
    for (;;) await countUpload(server.pool, rows[0].id)
  })

  assert.equal((await switchTo(nextPhone(server.phone), [])).statusCode, 429)
})

test("an upload by the old phone that arrives during the switch waits for it and is then refused", async (t) => {
  const server = await start(t)
  const keys = await record(server)
  const phone = nextPhone(server.phone)
  const { switchTo } = await newDevice(server)
  const adoptions = await adoptAll(server, phone)

  // The old phone uploads while the switch compares the adoptions with the stored blocks.
  let upload: ReturnType<typeof server.upload> | undefined
  const connect = server.pool.connect.bind(server.pool)
  server.pool.connect = ((...args: unknown[]) => {
    // pool.query passes a callback; only the transactions take the promise form.
    if (args.length) return (connect as (...a: unknown[]) => unknown)(...args)
    return wrapped()
  }) as typeof server.pool.connect
  const wrapped = async () => {
    const client: PoolClient = await connect()
    const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>
    client.query = (async (...args: unknown[]) => {
      if (!upload && typeof args[0] === "string" && args[0].startsWith("select day, hash from blocks")) {
        const block = makeBlock(server.phone, { key: keys[TODAY], first: 9 })
        upload = server.upload({ blocks: [block.toString("base64")] })
        // Until it either finished or waits for the account's lock.
        await Promise.race([upload, waitingFor(server.superuser, "%for key share of d%").catch(() => {})])
      }
      return query(...args)
    }) as typeof client.query
    return client
  }

  assert.equal((await switchTo(phone, adoptions)).statusCode, 201)
  assert.ok(upload)
  assert.equal((await upload).statusCode, 403)
  assert.equal((await server.superuser.query("select 1 from blocks")).rowCount, 3)
})

test("the app removes the lost phone first, then switches", async (t) => {
  const server = await start(t)
  await record(server)
  const phone = nextPhone(server.phone)
  const { switchTo } = await newDevice(server)

  assert.equal((await server.remove()).statusCode, 204)
  assert.equal((await switchTo(phone, await adoptAll(server, phone))).statusCode, 201)

  const readers = await server.superuser.query<{ reader: Buffer }>("select reader from key_copies")
  assert.ok(readers.rows.every((row) => row.reader.equals(readerId(server.phone.card.recovery))))
})

test("a resend or another phone arriving during a switch waits for it and gets the right answer", async (t) => {
  const server = await start(t)
  await record(server)
  const phone = nextPhone(server.phone)
  const first = await newDevice(server)
  const second = await newDevice(server, "Another phone")
  const adoptions = await adoptAll(server, phone)
  const late = nextPhone(server.phone)
  const lateAdoptions = await adoptAll(server, late)
  const holder = await server.superuser.connect()

  // A running switch holds the account; three requests queue up behind it.
  await holder.query("begin")
  await holder.query("select 1 from account_keys for update")
  const switched = first.switchTo(phone, adoptions)
  await waitingFor(server.superuser, "select generation from account_keys%")
  const resent = first.switchTo(phone, adoptions)
  const other = second.switchTo(late, lateAdoptions)
  await waitingFor(server.superuser, "select generation from account_keys%", 3)
  await holder.query("commit")
  holder.release()

  assert.deepEqual([(await switched).statusCode, (await resent).statusCode, (await other).statusCode], [201, 200, 409])
})

test("after a crash right after its switch the phone gets its day keys back with the recovery key", async (t) => {
  const server = await start(t)
  await record(server)
  const phone = nextPhone(server.phone)
  const { token, switchTo } = await newDevice(server)
  await switchTo(phone, await adoptAll(server, phone))
  const { rows } = await server.superuser.query("select id from devices where name = 'New phone'")
  const request = { v: 1, account: phone.card.account, device: rows[0].id, until: Math.floor(Date.now() / 1000) + 600 }
  const signedRequest = signed("colota/read/v1", [Buffer.from(JSON.stringify(request))], phone.rootKey)
  const copiesOf = async () => {
    const res = await server.app.inject({ url: `/v1/days?from=${TODAY - 1}&to=${TODAY}`, headers: as(token) })
    return res.json().days.flatMap((day: { keyCopies: string[] }) => day.keyCopies)
  }

  // It hasn't uploaded copies for its own key yet.
  assert.deepEqual(await copiesOf(), [])
  const allowed = await server.app.inject({
    method: "POST",
    url: "/v1/account/read",
    headers: as(token),
    payload: { request: signedRequest.toString("base64") }
  })
  assert.equal(allowed.statusCode, 204)
  assert.equal((await copiesOf()).length, 2)
})
