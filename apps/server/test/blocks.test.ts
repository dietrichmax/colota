import assert from "node:assert/strict"
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, randomUUID, sign } from "node:crypto"
import { test, type TestContext } from "node:test"
import type { Pool } from "pg"
import { buildApp } from "../src/app.ts"
import { inHousehold, migrate } from "../src/database.ts"
import { frame } from "../src/keys.ts"
import { countUpload } from "../src/limits.ts"
import { createDatabase } from "./database.ts"

const anna = { name: "Anna", email: "anna@example.com", password: "correct horse battery" }
const TODAY = Math.floor(Date.now() / 86_400_000)

const keyPair = (type: "ed25519" | "x25519") => {
  const { publicKey, privateKey } = generateKeyPairSync(type as "ed25519")
  return { privateKey, raw: Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString("base64") }
}

function signed(label: string, parts: Buffer[], key: KeyObject): Buffer {
  const body = frame(parts)
  return frame([body, sign(null, frame([Buffer.from(label), body]), key)])
}

/** A phone's keys and card, as setup on the phone makes them. */
function newPhone() {
  const root = keyPair("ed25519")
  const signer = keyPair("ed25519")
  const card = {
    v: 1,
    account: randomBytes(16).toString("base64"),
    device: randomBytes(16).toString("base64"),
    generation: 1,
    root: root.raw,
    recovery: keyPair("x25519").raw,
    kem: keyPair("x25519").raw,
    sign: signer.raw,
    signer: "root"
  }
  const cardBytes = signed("colota/phone/v1", [Buffer.from(JSON.stringify(card))], root.privateKey)
  return { card, cardBytes, signKey: signer.privateKey, rootKey: root.privateKey }
}
type Phone = ReturnType<typeof newPhone>

type BlockFields = {
  series?: string
  day?: number
  first?: number
  last?: number
  kind?: string
  key?: string
  replaces?: Buffer[]
  sealed?: number
  size?: number
}

/** A block as the phone seals it. The encrypted part is random bytes: the server never opens it. */
function makeBlock(phone: Phone, fields: BlockFields = {}, key = phone.signKey): Buffer {
  const header = {
    v: 1,
    account: phone.card.account,
    device: phone.card.device,
    generation: 1,
    series: fields.series ?? SERIES,
    day: fields.day ?? TODAY,
    first: fields.first ?? 1,
    last: fields.last ?? fields.first ?? 1,
    kind: fields.kind ?? "sync",
    key: fields.key ?? KEY,
    replaces: (fields.replaces ?? []).map((hash) => hash.toString("base64")),
    sealed: fields.sealed ?? Math.floor(Date.now() / 1000)
  }
  return signed(
    "colota/block/v1",
    [Buffer.from(JSON.stringify(header)), randomBytes(12), randomBytes(fields.size ?? 64)],
    key
  )
}

function makeCopy(phone: Phone, reader: string, fields: { key?: string; day?: number } = {}): Buffer {
  const header = {
    v: 1,
    account: phone.card.account,
    device: phone.card.device,
    generation: 1,
    key: fields.key ?? KEY,
    day: fields.day ?? TODAY,
    reader
  }
  return signed(
    "colota/key-copy/v1",
    [Buffer.from(JSON.stringify(header)), randomBytes(32), randomBytes(48)],
    phone.signKey
  )
}

const SERIES = randomBytes(16).toString("base64")
const KEY = randomBytes(16).toString("base64")
const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest()

/** Anna sets up the server, pairs her phone and registers its keys. */
async function start(t: TestContext, options?: Parameters<typeof buildApp>[1]) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool, options)
  t.after(() => app.close())

  const setup = await app.inject({ method: "POST", url: "/api/setup", payload: anna })
  const session = setup.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  const pairPhone = async (name = "Pixel 7") => {
    const { code } = (
      await app.inject({
        method: "POST",
        url: "/api/pairings",
        cookies: { "__Host-session": session },
        payload: { password: anna.password }
      })
    ).json()
    return (await app.inject({ method: "POST", url: "/v1/pair", payload: { code, name } })).json().token as string
  }
  const token = await pairPhone()
  const phone = newPhone()
  await app.inject({
    method: "POST",
    url: "/v1/account",
    headers: { authorization: `Bearer ${token}` },
    payload: { card: phone.cardBytes.toString("base64") }
  })
  const upload = (payload: object, as = token) =>
    app.inject({ method: "POST", url: "/v1/batches", headers: { authorization: `Bearer ${as}` }, payload })
  const send = async (items: { keyCopies?: Buffer[]; blocks?: Buffer[] }, as = token) => {
    const res = await upload(
      {
        keyCopies: items.keyCopies?.map((item) => item.toString("base64")),
        blocks: items.blocks?.map((item) => item.toString("base64"))
      },
      as
    )
    assert.equal(res.statusCode, 200, res.body)
    return res.json() as { keyCopies: { hash: string; result: string }[]; blocks: { hash: string; result: string }[] }
  }
  const results = async (blocks: Buffer[], as?: string) =>
    (await send({ blocks }, as)).blocks.map((block) => block.result)
  // Both readers of the day key: the phone itself and the recovery key.
  const copies = (key = KEY, day = TODAY) => [
    makeCopy(phone, phone.card.kem, { key, day }),
    makeCopy(phone, phone.card.recovery, { key, day })
  ]
  const remove = async () => {
    const { rows } = await db.superuser.query("select id from devices where name = 'Pixel 7'")
    return app.inject({
      method: "DELETE",
      url: `/api/devices/${rows[0].id}`,
      payload: { password: anna.password },
      cookies: { "__Host-session": session }
    })
  }
  return { ...db, app, phone, token, session, pairPhone, upload, send, results, copies, remove }
}

test("a block is stored once both readers hold a copy of its key, and sending it again is safe", async (t) => {
  const { phone, send, results, copies, superuser } = await start(t)
  const block = makeBlock(phone)

  assert.deepEqual(await results([block]), ["missing_key_copy"])
  // Copies of the same key for another day don't count.
  await send({ keyCopies: copies(KEY, TODAY) })
  assert.deepEqual(await results([makeBlock(phone, { day: TODAY - 1 })]), ["missing_key_copy"])
  await superuser.query("delete from key_copies")
  await send({ keyCopies: [copies()[0]] })
  assert.deepEqual(await results([block]), ["missing_key_copy"])
  const answer = await send({ keyCopies: [copies()[1]], blocks: [block] })
  const again = await results([block])

  assert.deepEqual(answer.blocks, [{ hash: hashOf(block).toString("base64"), result: "stored" }])
  assert.deepEqual(again, ["already_stored"])
  const stored = await superuser.query("select block from blocks")
  assert.ok(stored.rows[0].block.equals(block))
})

test("a key copy is never overwritten, and all copies of one key are for one day", async (t) => {
  const { phone, send } = await start(t)
  const copy = makeCopy(phone, phone.card.kem)
  const result = async (item: Buffer) => (await send({ keyCopies: [item] })).keyCopies[0].result

  assert.equal(await result(copy), "stored")
  assert.equal(await result(copy), "already_stored")
  assert.equal(await result(makeCopy(phone, phone.card.kem)), "conflict")
  assert.equal(await result(makeCopy(phone, phone.card.recovery, { day: TODAY - 1 })), "conflict")
  assert.equal(await result(makeCopy(phone, phone.card.recovery)), "stored")
  // In v1 nobody else reads.
  assert.equal(await result(makeCopy(phone, keyPair("x25519").raw)), "invalid")
})

test("only the recording phone's signature over the exact header counts", async (t) => {
  const { phone, send, results, copies } = await start(t)
  await send({ keyCopies: copies() })
  const other = newPhone()
  const fields = (changes: object = {}) => ({
    v: 1,
    account: phone.card.account,
    device: phone.card.device,
    generation: 1,
    series: SERIES,
    day: TODAY,
    first: 1,
    last: 1,
    kind: "sync",
    key: KEY,
    replaces: [],
    sealed: 1,
    ...changes
  })
  const sealWith = (json: string) =>
    signed("colota/block/v1", [Buffer.from(json), randomBytes(12), randomBytes(64)], phone.signKey)
  const header = (changes: object) => sealWith(JSON.stringify(fields(changes)))
  const spaced = sealWith(JSON.stringify(fields(), null, 1))

  assert.deepEqual(
    await results([
      makeBlock(phone, {}, phone.rootKey),
      makeBlock(phone, {}, other.signKey),
      header({ account: other.card.account }),
      header({ device: other.card.device }),
      header({ generation: 2 }),
      header({ kind: "summary" }),
      header({ replaces: ["AAAA"] }),
      signed(
        "colota/block/v1",
        [Buffer.from(JSON.stringify(fields())), randomBytes(11), randomBytes(64)],
        phone.signKey
      ),
      signed(
        "colota/key-copy/v1",
        [Buffer.from(JSON.stringify(fields())), randomBytes(12), randomBytes(64)],
        phone.signKey
      ),
      spaced
    ]),
    Array(10).fill("invalid")
  )
  const copy = makeCopy(phone, phone.card.kem, { key: randomBytes(16).toString("base64") })
  copy[copy.length - 1] ^= 1
  assert.equal((await send({ keyCopies: [copy] })).keyCopies[0].result, "invalid")
})

test("days, upload numbers and sizes stay within their bounds", async (t) => {
  const { phone, send, results, copies } = await start(t)
  const year2000 = Date.UTC(2000, 0, 1) / 86_400_000
  await send({ keyCopies: copies() })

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
  const tomorrow = randomBytes(16).toString("base64")
  await send({ keyCopies: copies(tomorrow, TODAY + 1) })
  assert.deepEqual(await results([makeBlock(phone, { day: TODAY + 1, key: tomorrow })]), ["stored"])
})

test("a block replaces exactly the blocks inside its range that it names, and their retries stay safe", async (t) => {
  const { phone, send, results, copies, superuser } = await start(t)
  await send({ keyCopies: copies() })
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

test("a stored block can't be replaced by one that also reaches past it", async (t) => {
  const { phone, send, results, copies } = await start(t)
  await send({ keyCopies: copies() })
  const day = makeBlock(phone, { first: 1, last: 10 })
  await results([day])

  assert.deepEqual(await results([makeBlock(phone, { first: 5, last: 5, replaces: [hashOf(day)] })]), ["overlap"])
})

test("two uploads that replace the same blocks at once can't both be stored", async (t) => {
  const { phone, send, results, copies, superuser } = await start(t)
  await send({ keyCopies: copies() })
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
  const { phone, send, results, copies, superuser } = await start(t)
  await send({ keyCopies: copies() })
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
  const { phone, send, results, copies } = await start(t)
  await send({ keyCopies: copies() })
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
  const { phone, send, results, copies, superuser } = await start(t)
  await send({ keyCopies: copies() })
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

  assert.match(String(await hold("update account_keys set generation = 2")), /403/)
  await superuser.query("update account_keys set generation = 1")
  assert.match(String(await hold("delete from devices")), /403/)
  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 0)
})

test("blocks of another device or generation never count as an overlap", async (t) => {
  const { phone, send, results, copies, superuser } = await start(t)
  await send({ keyCopies: copies() })
  // What a phone switch will leave behind: the same series and numbers from another device and generation.
  await superuser.query(
    `insert into blocks (user_id, household_id, day, device_identity, generation, series, first, last, key_id, hash, block)
     select user_id, household_id, $1, $2, g, decode($3, 'base64'), 1, 1, '\\x00', sha256(g::text::bytea || $2), '\\x00'
     from account_keys, (values (1), (2)) as gs (g)`,
    [TODAY, randomBytes(16), SERIES]
  )
  await superuser.query(
    `insert into blocks (user_id, household_id, day, device_identity, generation, series, first, last, key_id, hash, block)
     select user_id, household_id, $1, decode($2, 'base64'), 2, decode($3, 'base64'), 1, 1, '\\x00', '\\x01', '\\x00'
     from account_keys`,
    [TODAY, phone.card.device, SERIES]
  )

  assert.deepEqual(await results([makeBlock(phone)]), ["stored"])
})

test("a sync that spans midnight keeps its upload numbers on both days", async (t) => {
  const { phone, send, results, copies } = await start(t)
  const yesterday = randomBytes(16).toString("base64")
  await send({ keyCopies: [...copies(), ...copies(yesterday, TODAY - 1)] })

  assert.deepEqual(
    await results([makeBlock(phone, { day: TODAY - 1, key: yesterday, first: 7 }), makeBlock(phone, { first: 7 })]),
    ["stored", "stored"]
  )
})

test("a key copy must name this account, its recording phone and generation", async (t) => {
  const { phone, send } = await start(t)
  const other = newPhone()
  const copy = (changes: object, encapsulated = 32) => {
    const header = {
      v: 1,
      account: phone.card.account,
      device: phone.card.device,
      generation: 1,
      key: KEY,
      day: TODAY,
      reader: phone.card.kem,
      ...changes
    }
    return signed(
      "colota/key-copy/v1",
      [Buffer.from(JSON.stringify(header)), randomBytes(encapsulated), randomBytes(48)],
      phone.signKey
    )
  }

  const answer = await send({
    keyCopies: [
      copy({ account: other.card.account }),
      copy({ device: other.card.device }),
      copy({ generation: 2 }),
      copy({}, 31)
    ]
  })

  assert.deepEqual(
    answer.keyCopies.map((item) => item.result),
    Array(4).fill("invalid")
  )
})

test("an admin's storage limit counts blocks and key copies, and a wrong setting stops the server", async (t) => {
  const { phone, send, results, copies, pool } = await start(t, { COLOTA_USER_STORAGE_MB: "1" })
  await send({ keyCopies: copies() })

  assert.deepEqual(await results([makeBlock(phone, { size: 900 * 1024 })]), ["stored"])
  assert.deepEqual(await results([makeBlock(phone, { first: 2, size: 200 * 1024 })]), ["over_quota"])
  const more = makeCopy(phone, phone.card.kem, { key: randomBytes(16).toString("base64") })
  assert.equal((await send({ keyCopies: [more] })).keyCopies[0].result, "stored")
  for (const value of ["0", "-1", "1.5", "lots", "99999999"]) {
    assert.throws(() => buildApp(pool, { COLOTA_USER_STORAGE_MB: value }), /COLOTA_USER_STORAGE_MB/)
  }
})

test("key copies count towards the admin's limit too", async (t) => {
  const { phone, send, results, copies } = await start(t, { COLOTA_USER_STORAGE_MB: "1" })
  await send({ keyCopies: copies() })
  const overhead = makeBlock(phone, { size: 16 }).length - 16
  // Fits on its own, but not next to the two key copies already stored.
  const block = makeBlock(phone, { size: 1024 * 1024 - 100 - overhead })

  assert.deepEqual(await results([block]), ["over_quota"])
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
  // Above Fastify's default of 1 MiB, below this route's 4 MiB.
  assert.equal((await upload({ blocks: ["A".repeat(2 * 1024 * 1024)] })).json().blocks[0].result, "invalid")
  assert.equal((await upload({ blocks: ["A".repeat(4 * 1024 * 1024)] })).statusCode, 413)
  await assert.rejects(async () => {
    for (;;) await countUpload(pool, rows[0].id)
  })
  assert.equal((await upload({ blocks: [] })).statusCode, 429)
  // Counted before the body is read, so a refused body counts too.
  assert.equal((await upload({ blocks: [], status: {} })).statusCode, 429)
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
  const { phone, send, results, copies } = await start(t)
  const yesterday = randomBytes(16).toString("base64")
  await send({ keyCopies: [...copies(), ...copies(yesterday, TODAY - 1)] })
  for (let first = 1; first <= 4; first++) {
    await results([makeBlock(phone, { day: TODAY - 1, key: yesterday, first, size: 1900 * 1024 })])
  }

  assert.deepEqual(await results([makeBlock(phone, { first: 1, size: 1900 * 1024 })]), ["stored"])
})

test("replaced hashes older than 30 days are removed during the user's uploads", async (t) => {
  const { phone, send, results, copies, superuser } = await start(t)
  await send({ keyCopies: copies() })
  const one = makeBlock(phone, { first: 1 })
  await results([one])
  await results([makeBlock(phone, { first: 1, last: 2, replaces: [hashOf(one)] })])
  await superuser.query("update replaced_hashes set replaced_at = now() - interval '31 days'")
  await superuser.query(
    "insert into replaced_hashes select user_id, household_id, '\\x02', day, now() - interval '29 days' from blocks"
  )

  await results([makeBlock(phone, { first: 3 })])

  // Only the one past 30 days is gone.
  assert.equal((await superuser.query("select 1 from replaced_hashes")).rowCount, 1)
})

test("blocks stay when their device is removed, and only their household sees them", async (t) => {
  const { phone, send, results, copies, pool, superuser } = await start(t)
  await send({ keyCopies: copies() })
  await results([makeBlock(phone)])

  await superuser.query("delete from devices")
  await superuser.query(
    `insert into replaced_hashes (user_id, household_id, hash, day) select user_id, household_id, '\\x01', day from blocks;
     insert into deletions select user_id, household_id, day - 1, now() from blocks`
  )
  const outside = await Promise.all(
    ["blocks", "key_copies", "replaced_hashes", "deletions"].map((table) => pool.query(`select 1 from ${table}`))
  )
  const other = await inHousehold(pool, randomUUID(), (client) => client.query("update blocks set block = '\\x00'"))

  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 1)
  assert.deepEqual(
    [...outside, other].map((result) => result.rowCount),
    [0, 0, 0, 0, 0]
  )
})

/** Waits until a query matching `pattern` waits for a lock, so a test can line requests up in a known order. */
async function waitingFor(superuser: Pool, pattern: string) {
  for (let i = 0; i < 250; i++) {
    const { rowCount } = await superuser.query(
      "select 1 from pg_stat_activity where wait_event_type = 'Lock' and query like $1",
      [pattern]
    )
    if (rowCount) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`Nothing waits for a lock on ${pattern}`)
}

test("removing the recording phone keeps its history and stops its uploads", async (t) => {
  const { phone, send, results, copies, upload, remove, superuser } = await start(t)
  await send({ keyCopies: copies() })
  await results([makeBlock(phone)])

  assert.equal((await remove()).statusCode, 204)

  assert.equal((await upload({ blocks: [makeBlock(phone, { first: 2 }).toString("base64")] })).statusCode, 401)
  assert.equal((await superuser.query("select 1 from blocks")).rowCount, 1)
  assert.equal((await superuser.query("select 1 from key_copies")).rowCount, 2)
  assert.equal((await superuser.query("select 1 from cards")).rowCount, 1)
})

test("a removal that comes first stops an upload that waits behind it", async (t) => {
  const { phone, send, copies, upload, remove, superuser } = await start(t)
  await send({ keyCopies: copies() })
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
  const { phone, send, copies, upload, remove, superuser } = await start(t)
  await send({ keyCopies: copies() })
  const block = makeBlock(phone)
  // An unfinished row with the block's hash makes the upload wait after it locked the account and the phone.
  const lock = await superuser.connect()
  await lock.query("begin")
  await lock.query(
    `insert into blocks (user_id, household_id, day, device_identity, generation, series, first, last, key_id, hash, block)
     select user_id, household_id, 0, '\\x00', 1, '\\x00', 1, 1, '\\x00', $1, '\\x00' from account_keys`,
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

test("a removed phone can't come back, even with its own card, until the phone switch exists", async (t) => {
  const { app, phone, pairPhone, remove } = await start(t)
  await remove()
  const found = await pairPhone("Found again")

  const again = await app.inject({
    method: "POST",
    url: "/v1/account",
    headers: { authorization: `Bearer ${found}` },
    payload: { card: phone.cardBytes.toString("base64") }
  })

  assert.equal(again.statusCode, 409)
})
