import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test } from "node:test"
import pg from "pg"
import { buildApp } from "../src/app.ts"
import { frame } from "../src/history/bytes.ts"
import { countRead, countUpload } from "../src/http/limits.ts"
import {
  anna,
  hashOf,
  looseBase64,
  makeBlock,
  makeLiveBlock,
  newPhone,
  SERIES,
  start,
  TODAY,
  waitingFor
} from "./phone.ts"

test("a block is stored, and sending it again is safe", async (t) => {
  const { phone, send, results, superuser } = await start(t)
  const block = makeBlock(phone)

  const answer = await send([block])
  const again = await results([block])

  assert.deepEqual(answer.blocks, [{ hash: hashOf(block).toString("base64"), result: "stored" }])
  assert.deepEqual(again, ["already_stored"])
  const stored = await superuser.query("select block from blocks")
  assert.ok(stored.rows[0].block.equals(block))
})

test("only the exact header of this account and its recording phone counts", async (t) => {
  const { phone, results } = await start(t)
  const other = newPhone()
  const fields = (changes: object = {}) => ({
    v: 2,
    account: phone.account,
    device: phone.device,
    series: SERIES,
    day: TODAY,
    first: 1,
    last: 1,
    kind: "sync",
    replaces: [],
    sealed: Math.floor(Date.now() / 1000),
    ...changes
  })
  const seal = (json: string, iv = 12, sealed = 64) => frame([Buffer.from(json), randomBytes(iv), randomBytes(sealed)])
  const header = (changes: object) => seal(JSON.stringify(fields(changes)))

  assert.deepEqual(
    await results([
      header({ account: other.account }),
      header({ device: other.device }),
      // A block of the old format, which carried a generation and a key ID.
      header({ v: 1 }),
      header({ kind: "week" }),
      header({ replaces: ["AAAA"] }),
      seal(JSON.stringify(fields()), 11),
      // Shorter than the GCM tag alone.
      seal(JSON.stringify(fields()), 12, 15),
      // The header is the additional data of the encryption, so every reader must see the same fields in it.
      seal(JSON.stringify(fields(), null, 1)),
      seal(JSON.stringify(Object.fromEntries(Object.entries(fields()).reverse()))),
      // Some parsers keep the first of two equal keys, JavaScript keeps the last.
      seal(JSON.stringify(fields()).replace('"day":', `"day":${TODAY - 1},"day":`)),
      seal(JSON.stringify(fields()).replace('"first":1', '"first":1.0')),
      seal(JSON.stringify(fields()).replace('"v":2', '"\\u0076":2')),
      frame([Buffer.from(JSON.stringify(fields())), randomBytes(12)])
    ]),
    Array(13).fill("invalid")
  )
  assert.deepEqual(await results([header({})]), ["stored"])
})

test("days, upload numbers and sizes stay within their bounds", async (t) => {
  const { phone, results } = await start(t)
  const year2000 = Date.UTC(2000, 0, 1) / 86_400_000

  assert.deepEqual(
    await results([
      makeBlock(phone, { day: year2000 - 1 }),
      makeBlock(phone, { day: TODAY + 2 }),
      makeBlock(phone, { first: 0, last: 0 }),
      makeBlock(phone, { first: 3, last: 2 }),
      makeBlock(phone, { first: 2 ** 31, last: 2 ** 31 }),
      makeBlock(phone, { size: 2 * 1024 * 1024 }),
      // Seal times in milliseconds, far ahead or before 2000 would break the delete rule.
      makeBlock(phone, { sealed: Date.now() }),
      makeBlock(phone, { sealed: 1e300 }),
      makeBlock(phone, { sealed: Date.UTC(1999, 0, 1) / 1000 })
    ]),
    [...Array(5).fill("out_of_range"), "too_big", ...Array(3).fill("out_of_range")]
  )
  // Tomorrow is allowed, for a phone clock slightly ahead of the server's.
  assert.deepEqual(await results([makeBlock(phone, { day: TODAY + 1 })]), ["stored"])
})

test("a refused block is answered with its hash, so the phone knows which one it was", async (t) => {
  const { phone, send } = await start(t)
  const blocks = [makeBlock(phone, { size: 2 * 1024 * 1024 }), randomBytes(64), makeBlock(phone, { day: TODAY + 2 })]

  const answer = await send(blocks)

  assert.deepEqual(
    answer.blocks,
    ["too_big", "invalid", "out_of_range"].map((result, i) => ({ hash: hashOf(blocks[i]).toString("base64"), result }))
  )
})

test("a block replaces exactly the blocks inside its range that it names, and their retries stay safe", async (t) => {
  const { phone, results, superuser } = await start(t)
  const one = makeBlock(phone, { first: 1 })
  const two = makeBlock(phone, { first: 2 })
  assert.deepEqual(await results([one, two]), ["stored", "stored"])

  const unnamed = makeBlock(phone, { first: 1, last: 2, replaces: [hashOf(one)] })
  const reaching = makeBlock(phone, { first: 2, last: 3, replaces: [] })
  // Any order: the server compares the named blocks as a set.
  const combined = makeBlock(phone, { first: 1, last: 2, kind: "day", replaces: [hashOf(two), hashOf(one)] })
  const otherSeries = makeBlock(phone, { series: randomBytes(16).toString("base64"), first: 1, last: 5 })

  assert.deepEqual(await results([unnamed, reaching, combined, otherSeries]), [
    "overlap",
    "overlap",
    "stored",
    "stored"
  ])
  // A late retry of a replaced block must not come back.
  assert.deepEqual(await results([one, two]), ["already_stored", "already_stored"])
  const { rows } = await superuser.query("select first, last from blocks order by first, last")
  assert.deepEqual(rows, [
    { first: 1, last: 2 },
    { first: 1, last: 5 }
  ])
})

test("an upload reads one stored block more than its block names, since a day can hold tens of thousands", async (t) => {
  const { phone, results } = await start(t)
  const stored = Array.from({ length: 20 }, (_, i) => makeBlock(phone, { first: i + 1 }))
  await results(stored)
  const read: number[] = []
  const query = pg.Client.prototype.query
  t.mock.method(pg.Client.prototype, "query", function (this: pg.Client, ...args: unknown[]) {
    const result = Reflect.apply(query, this, args)
    if (String(args[0]).includes("first <= $6")) result.then(({ rows }: { rows: unknown[] }) => read.push(rows.length))
    return result
  })

  const overAll = makeBlock(phone, { first: 1, last: 20 })
  const overAllNamingTwo = makeBlock(phone, { first: 1, last: 20, replaces: [hashOf(stored[0]), hashOf(stored[1])] })
  const overTwo = makeBlock(phone, { first: 1, last: 2, replaces: [hashOf(stored[0]), hashOf(stored[1])] })

  assert.deepEqual(await results([overAll, overAllNamingTwo, overTwo]), ["overlap", "overlap", "stored"])
  assert.deepEqual(read, [1, 3, 2])
})

test("a stored block can't be replaced by one that also reaches past it", async (t) => {
  const { phone, results } = await start(t)
  const day = makeBlock(phone, { first: 1, last: 10 })
  await results([day])

  assert.deepEqual(await results([makeBlock(phone, { first: 5, last: 5, replaces: [hashOf(day)] })]), ["overlap"])
})

test("two uploads that replace the same blocks at once can't both be stored", async (t) => {
  const { phone, results, superuser } = await start(t)
  const one = makeBlock(phone, { first: 1 })
  await results([one])
  // Holding the stored block makes both uploads check it before either one can replace it.
  const lock = await superuser.connect()
  await lock.query("begin")
  await lock.query("select 1 from blocks for update")

  const pending = Promise.all(
    [2, 3].map((last) => results([makeBlock(phone, { first: 1, last, replaces: [hashOf(one)] })]))
  )
  await new Promise((resolve) => setTimeout(resolve, 300))
  await lock.query("commit")
  lock.release()
  const answers = await pending

  assert.deepEqual(answers.flat().sort(), ["overlap", "stored"])
  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 1)
})

test("a block of a deleted day that was sealed before the delete is answered deleted", async (t) => {
  const { phone, results, superuser } = await start(t)
  await superuser.query("insert into deletions select id, household_id, $1, now() from users where email = $2", [
    TODAY,
    anna.email
  ])
  const now = Math.floor(Date.now() / 1000)

  assert.deepEqual(
    await results([makeBlock(phone, { sealed: now - 60 }), makeBlock(phone, { first: 2, sealed: now + 60 })]),
    ["deleted", "stored"]
  )
})

test("a user's blocks of one day can't grow past 8 MiB", async (t) => {
  const { phone, results } = await start(t)
  const big = (first: number) => makeBlock(phone, { first, size: 1900 * 1024 })
  const stored = []
  for (let first = 1; first <= 4; first++) {
    const block = big(first)
    assert.deepEqual(await results([block]), ["stored"])
    stored.push(hashOf(block))
  }

  assert.deepEqual(await results([big(5)]), ["over_quota"])
  // Replacing a block only needs room for the difference.
  const swapped = makeBlock(phone, { first: 4, size: 1900 * 1024, replaces: [stored[3]] })
  assert.deepEqual(await results([swapped]), ["stored"])
  stored[3] = hashOf(swapped)
  // A day block that replaces them frees their space.
  const day = makeBlock(phone, { first: 1, last: 4, kind: "day", replaces: stored })
  assert.deepEqual(await results([day, big(5)]), ["stored", "stored"])
})

test("a phone switched or removed while its upload waits for the lock stores nothing", async (t) => {
  const { phone, results, superuser } = await start(t)
  const hold = async (change: string) => {
    const lock = await superuser.connect()
    await lock.query("begin")
    await lock.query("select 1 from account_keys for update")
    const pending = results([makeBlock(phone)]).catch((error: Error) => error.message)
    await new Promise((resolve) => setTimeout(resolve, 300))
    await lock.query(change)
    await lock.query("commit")
    lock.release()
    return pending
  }

  assert.match(String(await hold(`update account_keys set device_identity = '\\x${"00".repeat(16)}'`)), /403/)
  await superuser.query("update account_keys set device_identity = decode($1, 'base64')", [phone.device])
  assert.match(String(await hold("delete from devices")), /403/)
  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 0)
})

test("blocks of another phone never count as an overlap", async (t) => {
  const { phone, results, superuser } = await start(t)
  // What a phone switch leaves behind: the same series and numbers under another phone ID.
  await superuser.query(
    `insert into blocks (user_id, household_id, day, device_identity, series, first, last, hash, block)
     select user_id, household_id, $1, $2, decode($3, 'base64'), 1, 1, '\\x01', '\\x00' from account_keys`,
    [TODAY, randomBytes(16), SERIES]
  )

  assert.deepEqual(await results([makeBlock(phone)]), ["stored"])
})

test("a sync that spans midnight keeps its upload numbers on both days", async (t) => {
  const { phone, results } = await start(t)

  assert.deepEqual(await results([makeBlock(phone, { day: TODAY - 1, first: 7 }), makeBlock(phone, { first: 7 })]), [
    "stored",
    "stored"
  ])
})

test("an admin's storage limit counts the user's blocks, and a wrong setting stops the server", async (t) => {
  const { phone, results, pool } = await start(t, { COLOTA_USER_STORAGE_MB: "1" })

  assert.deepEqual(await results([makeBlock(phone, { size: 900 * 1024 })]), ["stored"])
  assert.deepEqual(await results([makeBlock(phone, { first: 2, size: 200 * 1024 })]), ["over_quota"])
  assert.deepEqual(
    await results([
      makeBlock(phone, { day: TODAY - 1, size: 70 * 1024 }),
      makeBlock(phone, { day: TODAY - 2, size: 70 * 1024 })
    ]),
    ["stored", "over_quota"],
    "blocks of one upload count together"
  )
  for (const value of ["0", "-1", "1.5", "lots", "99999999"]) {
    assert.throws(() => buildApp(pool, { COLOTA_USER_STORAGE_MB: value }), /COLOTA_USER_STORAGE_MB/)
  }
})

test("only the account's recording phone can upload", async (t) => {
  const { pairPhone, upload, app } = await start(t)
  const tablet = await pairPhone("Tablet")

  assert.equal((await upload({ blocks: [] }, tablet)).statusCode, 403)
  assert.equal((await app.inject({ method: "POST", url: "/v1/batches", payload: { blocks: [] } })).statusCode, 401)
})

test("unknown fields are refused, uploads are limited per device, and a body over 4 MiB is refused", async (t) => {
  const { upload, pool, superuser } = await start(t)
  const { rows } = await superuser.query("select id from devices")

  assert.equal((await upload({ blocks: [], status: {} })).statusCode, 400)
  // An app from before the account key still sends key copies, and must not think they were kept.
  assert.equal((await upload({ blocks: [], keyCopies: [] })).statusCode, 400)
  // Above Fastify's default of 1 MiB, below this route's 4 MiB.
  assert.equal((await upload({ blocks: ["A".repeat(2 * 1024 * 1024)] })).json().blocks[0].result, "invalid")
  assert.equal((await upload({ blocks: ["A".repeat(4 * 1024 * 1024)] })).statusCode, 413)
  // A full read limit leaves uploads alone.
  await assert.rejects(async () => {
    for (;;) await countRead(pool, rows[0].id)
  })
  assert.equal((await upload({ blocks: [], status: {} })).statusCode, 400)
  await assert.rejects(async () => {
    for (;;) await countUpload(pool, rows[0].id)
  })
  assert.equal((await upload({ blocks: [] })).statusCode, 429)
  // Counted before the body is read, so a refused body counts too, even one too large to read.
  assert.equal((await upload({ blocks: [], status: {} })).statusCode, 429)
  assert.equal((await upload({ blocks: ["A".repeat(4 * 1024 * 1024)] })).statusCode, 429)
})

test("each device has its own upload limit", async (t) => {
  const { pairPhone, upload, pool, superuser } = await start(t)
  const tablet = await pairPhone("Tablet")
  const { rows } = await superuser.query("select id from devices where name = 'Pixel 7'")
  await assert.rejects(async () => {
    for (;;) await countUpload(pool, rows[0].id)
  })

  // Not 429: the tablet's own limit is untouched, and it isn't the recording phone.
  assert.equal((await upload({ blocks: [] }, tablet)).statusCode, 403)
})

test("a full day doesn't stop uploads for another day", async (t) => {
  const { phone, results } = await start(t)
  for (let first = 1; first <= 4; first++) {
    await results([makeBlock(phone, { day: TODAY - 1, first, size: 1900 * 1024 })])
  }

  assert.deepEqual(await results([makeBlock(phone, { first: 1, size: 1900 * 1024 })]), ["stored"])
})

test("replaced hashes older than 30 days are removed during the user's uploads", async (t) => {
  const { phone, results, superuser } = await start(t)
  const one = makeBlock(phone, { first: 1 })
  await results([one])
  await results([makeBlock(phone, { first: 1, last: 2, replaces: [hashOf(one)] })])
  await superuser.query("update replaced_hashes set replaced_at = now() - interval '31 days'")
  await superuser.query(
    "insert into replaced_hashes select user_id, household_id, '\\x02', now() - interval '29 days' from blocks"
  )

  await results([makeBlock(phone, { first: 3 })])

  // Only the one past 30 days is gone.
  assert.equal((await superuser.query("select 1 from replaced_hashes")).rowCount, 1)
})

test("removing the recording phone keeps its history and stops its uploads", async (t) => {
  const { phone, results, upload, remove, superuser } = await start(t)
  await results([makeBlock(phone)])

  assert.equal((await remove()).statusCode, 204)

  assert.equal((await upload({ blocks: [makeBlock(phone, { first: 2 }).toString("base64")] })).statusCode, 401)
  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 1)
  assert.equal((await superuser.query("select 1 from account_keys")).rowCount, 1)
})

test("a removal that comes first stops an upload that waits behind it", async (t) => {
  const { phone, upload, remove, superuser } = await start(t)
  const lock = await superuser.connect()
  await lock.query("begin")
  await lock.query("select 1 from devices for update")

  const removing = remove()
  await waitingFor(superuser, "delete from devices%")
  const uploading = upload({ blocks: [makeBlock(phone).toString("base64")] })
  await waitingFor(superuser, "%for key share of d%")
  await lock.query("commit")
  lock.release()

  assert.equal((await removing).statusCode, 204)
  assert.equal((await uploading).statusCode, 403)
  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 0)
})

test("a removal waits for an upload that already holds the phone, so the upload finishes whole", async (t) => {
  const { phone, upload, remove, superuser } = await start(t)
  const block = makeBlock(phone)
  // An unfinished row with the block's hash makes the upload wait after it locked the account and the phone.
  const lock = await superuser.connect()
  await lock.query("begin")
  await lock.query(
    `insert into blocks (user_id, household_id, day, device_identity, series, first, last, hash, block)
     select user_id, household_id, 0, '\\x00', '\\x00', 1, 1, $1, '\\x00' from account_keys`,
    [hashOf(block)]
  )

  const uploading = upload({ blocks: [block.toString("base64")] })
  await waitingFor(superuser, "%insert into blocks%")
  const removing = remove()
  await waitingFor(superuser, "delete from devices%")
  await lock.query("rollback")
  lock.release()

  assert.equal((await uploading).json().blocks[0].result, "stored")
  assert.equal((await removing).statusCode, 204)
})

test("a removed phone can't register again; only a switch brings a phone back in", async (t) => {
  const { app, phone, pairPhone, remove } = await start(t)
  await remove()
  const found = await pairPhone("Found again")

  const again = await app.inject({
    method: "POST",
    url: "/v1/account",
    headers: { authorization: `Bearer ${found}` },
    payload: phone
  })

  assert.equal(again.statusCode, 409)
})

test("a block in another base64 spelling of its bytes is refused on every upload route, so a block has one text", async (t) => {
  const { app, phone, token, session, results } = await start(t)
  const asPhone = { headers: { authorization: `Bearer ${token}` } }
  const asBrowser = { cookies: { "__Host-session": session } }
  const post = (url: string, payload: object, as: object) => app.inject({ method: "POST", url, payload, ...as })
  const imported = (await post("/api/imports", { password: anna.password }, asBrowser)).json()
  const link = (await post("/v1/live-links", { hours: 1 }, asPhone)).json().id
  const block = makeBlock(phone)
  assert.deepEqual(Buffer.from(looseBase64(block), "base64"), block)

  const sent = [
    await post("/v1/batches", { blocks: [looseBase64(block)] }, asPhone),
    await post(
      "/api/imports/batches",
      { token: imported.token, blocks: [looseBase64(makeBlock({ ...phone, device: imported.id }, { kind: "day" }))] },
      asBrowser
    ),
    await post(`/v1/live-links/${link}/blocks`, { blocks: [looseBase64(makeLiveBlock(link))] }, asPhone)
  ]

  assert.deepEqual(
    sent.map((res) => res.statusCode),
    [400, 400, 400]
  )
  assert.deepEqual(await results([block]), ["stored"])
})
