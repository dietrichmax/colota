import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test } from "node:test"
import type { PoolClient } from "pg"
import { countRead, countSessionRead, countUpload } from "../src/http/limits.ts"
import { hashOf, makeBlock, newPhone, SERIES, start, TODAY } from "./phone.ts"
import { loginKey } from "./loginKey.ts"

type Server = Awaited<ReturnType<typeof start>>

const get = (server: Server, url: string, token = server.token) =>
  server.app.inject({ url, headers: { authorization: `Bearer ${token}` } })

/** A day's blocks, uploaded by the recording phone. */
async function fillDay(server: Server, day: number, blocks = 1, size = 64) {
  const sent = Array.from({ length: blocks }, (_, i) => makeBlock(server.phone, { day, first: i + 1, size }))
  for (const block of sent) assert.deepEqual(await server.results([block]), ["stored"])
  return sent
}

test("the recording phone reads the account and its days", async (t) => {
  const server = await start(t)
  const { phone } = server
  const today = await fillDay(server, TODAY, 2)
  await fillDay(server, TODAY - 3)

  const account = (await get(server, "/v1/account")).json()
  const days = (await get(server, `/v1/days?from=${TODAY - 7}&to=${TODAY}`)).json()

  const { restoreId, ...rest } = account
  assert.deepEqual(rest, {
    account: phone.account,
    keyCheck: phone.keyCheck,
    firstDay: TODAY - 3,
    lastDay: TODAY,
    wrappedKey: false
  })
  // A server that was never restored still has one, so a phone holds a value to compare from its first read.
  assert.match(restoreId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  assert.deepEqual(
    days.days.map((day: { day: number }) => day.day),
    [TODAY - 3, TODAY]
  )
  assert.deepEqual(days.days[1], {
    day: TODAY,
    inventory: today.map((block, i) => ({
      hash: hashOf(block).toString("base64"),
      device: phone.device,
      series: SERIES,
      first: i + 1,
      last: i + 1
    }))
  })
  assert.equal(days.next, null)
})

test("the blocks themselves come only when asked for, exactly as stored", async (t) => {
  const server = await start(t)
  const sent = await fillDay(server, TODAY, 3)

  const { days } = (await get(server, `/v1/days?from=${TODAY}&to=${TODAY}&blocks=true`)).json()

  // Each block sits in its own inventory entry, so nothing depends on two lists being in the same order.
  assert.deepEqual(
    days[0].inventory.map((entry: { hash: string; block: string }) => [entry.hash, entry.block]),
    sent.map((block) => [hashOf(block).toString("base64"), block.toString("base64")])
  )
})

test("pages hold whole days, and the next page starts at the first day not sent", async (t) => {
  const server = await start(t)
  // Three days of about 5.6 MiB each: one day fits a page, two don't.
  const filled = []
  for (const day of [TODAY - 2, TODAY - 1, TODAY]) filled.push(await fillDay(server, day, 3, 1900 * 1024))

  const received: string[] = []
  let from: number | null = TODAY - 2
  let pages = 0
  while (from !== null) {
    const res = await get(server, `/v1/days?from=${from}&to=${TODAY}&blocks=true`)
    const page: { days: { inventory: { block: string }[] }[]; next: number | null } = res.json()
    assert.equal(page.days.length, 1)
    for (const day of page.days) received.push(...day.inventory.map((entry) => entry.block))
    from = page.next
    pages++
  }

  assert.equal(pages, 3)
  assert.deepEqual(
    received,
    filled.flatMap((sent) => sent.map((block) => block.toString("base64")))
  )
})

test("every phone of the user reads, so a new phone can take over, and only the seed opens what it reads", async (t) => {
  const server = await start(t)
  const sent = await fillDay(server, TODAY)
  const token = await server.pairPhone("New phone")

  assert.equal((await get(server, "/v1/account", token)).statusCode, 200)
  const { days } = (await get(server, `/v1/days?from=${TODAY}&to=${TODAY}&blocks=true`, token)).json()
  assert.equal(days[0].inventory[0].block, sent[0].toString("base64"))
})

const browse = (server: Server, url: string, session: string | null = server.session) =>
  server.app.inject({ url, cookies: session ? { "__Host-session": session } : undefined })

test("a signed-in browser reads the account and days as a phone does", async (t) => {
  const server = await start(t)
  const sent = await fillDay(server, TODAY)

  const account = await browse(server, "/api/account")
  const days = await browse(server, `/api/days?from=${TODAY - 1}&to=${TODAY}&blocks=true`)

  const { wrappedKey, ...phoneAnswer } = (await get(server, "/v1/account")).json()
  assert.deepEqual(account.json(), { ...phoneAnswer, unlockable: wrappedKey })
  const [day] = days.json().days
  assert.deepEqual(
    day.inventory.map((entry: { block: string }) => entry.block),
    sent.map((block) => block.toString("base64"))
  )
})

test("a browser needs a session, and one without keys is told so, so it can point to the app", async (t) => {
  const server = await start(t)
  await fillDay(server, TODAY)
  const invite = await server.app.inject({
    method: "POST",
    url: "/api/invites",
    cookies: { "__Host-session": server.session }
  })
  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
  const accepted = await server.app.inject({
    method: "POST",
    url: "/api/invites/accept",
    payload: { token: invite.json().token, ...ben }
  })
  const benSession = accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value

  assert.equal((await browse(server, "/api/account", null)).statusCode, 401)
  assert.equal((await browse(server, `/api/days?from=${TODAY}&to=${TODAY}`, null)).statusCode, 401)
  assert.equal((await browse(server, "/api/account", benSession)).statusCode, 404)
  assert.equal((await browse(server, `/api/days?from=${TODAY}&to=${TODAY}`, benSession)).statusCode, 404)
  assert.equal((await browse(server, `/api/days?from=${TODAY}&to=${TODAY - 1}`)).statusCode, 400)
})

test("a browser's reads have their own limit, so a stolen session can't read without end", async (t) => {
  const server = await start(t)
  const { rows } = await server.superuser.query("select id from users")
  await assert.rejects(async () => {
    for (;;) await countSessionRead(server.pool, rows[0].id)
  })

  assert.equal((await browse(server, "/api/account")).statusCode, 429)
  assert.equal((await browse(server, `/api/days?from=${TODAY}&to=${TODAY}`)).statusCode, 429)
  assert.equal((await get(server, "/v1/account")).statusCode, 200)
})

test("a household member's phone learns no account ID, since the account isn't theirs", async (t) => {
  const server = await start(t)
  const invite = await server.app.inject({
    method: "POST",
    url: "/api/invites",
    cookies: { "__Host-session": server.session }
  })
  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
  const accepted = await server.app.inject({
    method: "POST",
    url: "/api/invites/accept",
    payload: { token: invite.json().token, ...ben }
  })
  const benSession = accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  const { code } = (
    await server.app.inject({
      method: "POST",
      url: "/api/pairings",
      cookies: { "__Host-session": benSession },
      payload: { password: ben.password }
    })
  ).json()
  const benToken = (await server.app.inject({ method: "POST", url: "/v1/pair", payload: { code, name: "Ben" } })).json()
    .token

  assert.equal((await get(server, "/v1/device", benToken)).json().account, null)
})

test("ranges are checked, unknown query fields refused, and reads have their own limit", async (t) => {
  const server = await start(t)
  const status = async (query: string) => (await get(server, `/v1/days?${query}`)).statusCode
  const { rows } = await server.superuser.query("select id from devices where name = 'Pixel 7'")

  assert.equal(await status(`from=${TODAY}&to=${TODAY - 1}`), 400)
  assert.equal(await status(`from=${TODAY}&to=${TODAY}&reader=x`), 400)
  assert.equal(await status(`from=${TODAY}`), 400)
  // Beyond PostgreSQL's integers, which would otherwise be a 500.
  assert.equal(await status("from=99999999999&to=99999999999"), 400)
  assert.equal(await status(`from=-1&to=${TODAY}`), 400)
  // A full upload limit leaves reading alone.
  await assert.rejects(async () => {
    for (;;) await countUpload(server.pool, rows[0].id)
  })
  assert.equal(await status(`from=${TODAY}&to=${TODAY}`), 200)
  assert.equal((await get(server, "/v1/account")).statusCode, 200)
  await assert.rejects(async () => {
    for (;;) await countRead(server.pool, rows[0].id)
  })
  assert.equal(await status(`from=${TODAY}&to=${TODAY}`), 429)
  assert.equal((await get(server, "/v1/account")).statusCode, 429)
})

test("a phone of an account without keys is told so, so the app can set one up instead of restoring", async (t) => {
  const server = await start(t)
  await server.superuser.query("delete from account_keys")

  assert.equal((await get(server, "/v1/account")).statusCode, 404)
})

test("a day bigger than a page is still sent on its own, so a reader never gets stuck", async (t) => {
  const server = await start(t)
  await fillDay(server, TODAY)
  // More than a page, which uploads can't reach because of the daily limit.
  await server.superuser.query(
    `insert into blocks (user_id, household_id, day, device_identity, series, first, last, hash, block)
     select user_id, household_id, day, device_identity, series, f, f, sha256(f::text::bytea),
       decode(repeat('00', 5 * 1024 * 1024), 'hex')
     from blocks, (values (100), (101)) as more (f)`
  )

  const page = (await get(server, `/v1/days?from=${TODAY}&to=${TODAY}&blocks=true`)).json()

  assert.equal(page.days.length, 1)
  assert.equal(page.days[0].inventory.filter((entry: { block?: string }) => entry.block).length, 3)
  assert.equal(page.next, null)
})

test("pages without blocks are bounded too, by the number of entries", async (t) => {
  const server = await start(t)
  // About 12,000 entries over two days: more than one page of inventory.
  await server.superuser.query(
    `insert into blocks (user_id, household_id, day, device_identity, series, first, last, hash, block)
     select user_id, household_id, $1 + d, '\\x00', '\\x00', n, n, sha256((d * 100000 + n)::text::bytea), '\\x00'
     from account_keys, generate_series(0, 1) as d, generate_series(1, 6000) as n`,
    [TODAY - 1]
  )

  const first = (await get(server, `/v1/days?from=${TODAY - 1}&to=${TODAY}`)).json()
  const second = (await get(server, `/v1/days?from=${first.next}&to=${TODAY}`)).json()

  assert.deepEqual(
    first.days.map((day: { day: number }) => day.day),
    [TODAY - 1]
  )
  assert.equal(first.next, TODAY)
  assert.equal(second.days[0].inventory.length, 6000)
  assert.equal(second.next, null)
})

test("another person in the household reads none of these days", async (t) => {
  const server = await start(t)
  await fillDay(server, TODAY - 1)
  const invite = await server.app.inject({
    method: "POST",
    url: "/api/invites",
    cookies: { "__Host-session": server.session }
  })
  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
  const accepted = await server.app.inject({
    method: "POST",
    url: "/api/invites/accept",
    payload: { token: invite.json().token, ...ben }
  })
  const benSession = accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  const { code } = (
    await server.app.inject({
      method: "POST",
      url: "/api/pairings",
      cookies: { "__Host-session": benSession },
      payload: { password: ben.password }
    })
  ).json()
  const benToken = (await server.app.inject({ method: "POST", url: "/v1/pair", payload: { code, name: "Ben" } })).json()
    .token
  const benPhone = newPhone()
  await server.app.inject({
    method: "POST",
    url: "/v1/account",
    headers: { authorization: `Bearer ${benToken}` },
    payload: benPhone
  })
  await server.send([makeBlock(benPhone)], benToken)

  const range = `/v1/days?from=${TODAY - 1}&to=${TODAY}&blocks=true`
  const benDays = (await get(server, range, benToken)).json().days
  const annaDays = (await get(server, range)).json().days
  const account = (await get(server, "/v1/account", benToken)).json()

  assert.deepEqual(
    benDays.map((day: { day: number }) => day.day),
    [TODAY]
  )
  assert.deepEqual(
    annaDays.map((day: { day: number }) => day.day),
    [TODAY - 1]
  )
  assert.equal(account.firstDay, TODAY)
})

test("a combine that lands between a page's size and its blocks doesn't show in either", async (t) => {
  const server = await start(t)
  const parts = [1, 2].map((first) => makeBlock(server.phone, { first }))
  assert.deepEqual(await server.results(parts), ["stored", "stored"])

  // The phone combines the day while the read is between its queries.
  const combine = () => server.results([makeBlock(server.phone, { first: 1, last: 2, replaces: parts.map(hashOf) })])
  const connect = server.pool.connect.bind(server.pool)
  let armed = true
  server.pool.connect = ((...args: unknown[]) => {
    // pool.query passes a callback; only the transactions take the promise form.
    if (args.length) return (connect as (...a: unknown[]) => unknown)(...args)
    return wrapped()
  }) as typeof server.pool.connect
  const wrapped = async () => {
    const client: PoolClient = await connect()
    const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>
    client.query = (async (...args: unknown[]) => {
      if (armed && typeof args[0] === "string" && args[0].startsWith("select day, hash, device_identity")) {
        armed = false
        assert.deepEqual(await combine(), ["stored"])
      }
      return query(...args)
    }) as typeof client.query
    return client
  }

  const res = await server.app.inject({
    url: `/v1/days?from=${TODAY}&to=${TODAY}&blocks=true`,
    headers: { authorization: `Bearer ${server.token}` }
  })

  assert.equal(armed, false)
  assert.equal(res.statusCode, 200, res.body)
  const [day] = res.json().days
  assert.deepEqual(
    day.inventory.map((entry: { hash: string }) => entry.hash),
    parts.map((block) => hashOf(block).toString("base64"))
  )
  assert.deepEqual(
    day.inventory.map((entry: { block: string }) => entry.block),
    parts.map((block) => block.toString("base64"))
  )
})

const SUMMARIES = randomBytes(16).toString("base64")

test("a year reads a day's summary in place of its points, and the points of a day without one", async (t) => {
  const server = await start(t)
  const sent = await fillDay(server, TODAY - 1, 2)
  const summary = makeBlock(server.phone, {
    day: TODAY - 1,
    kind: "summary",
    series: SUMMARIES,
    first: 1,
    last: 2
  })
  assert.deepEqual(await server.results([summary]), ["stored"])
  const today = await fillDay(server, TODAY)
  const hashes = async (url: string, read = (url: string) => browse(server, url)) =>
    ((await read(url)).json().days as { inventory: { hash: string }[] }[]).map((day) =>
      day.inventory.map((entry) => entry.hash)
    )
  const hash = (block: Buffer) => hashOf(block).toString("base64")

  assert.deepEqual(await hashes(`/api/days?from=${TODAY - 1}&to=${TODAY}&summary=true`), [
    [hash(summary)],
    today.map(hash)
  ])
  assert.deepEqual(await hashes(`/api/days?from=${TODAY - 1}&to=${TODAY}`), [sent.map(hash), today.map(hash)])
  assert.deepEqual(
    (await hashes(`/v1/days?from=${TODAY - 1}&to=${TODAY}`, (url) => get(server, url))).map((day) => day.toSorted()),
    [[...sent, summary].map(hash).toSorted(), today.map(hash)]
  )
})

test("a year pages by the summaries it sends, so a page holds many days of big points", async (t) => {
  const server = await start(t)
  for (const day of [TODAY - 2, TODAY - 1, TODAY]) {
    await fillDay(server, day, 1, 900 * 1024)
    const summary = makeBlock(server.phone, { day, kind: "summary", series: SUMMARIES })
    assert.deepEqual(await server.results([summary]), ["stored"])
  }
  const next = async (summary: boolean) =>
    (await browse(server, `/api/days?from=${TODAY - 2}&to=${TODAY}&blocks=true&summary=${summary}`)).json().next

  assert.equal(await next(true), null)
  assert.equal(await next(false), TODAY)
})

test("after a switch a year takes each phone's own summary of a day, else its points, since a summary holds only its phone's points", async (t) => {
  const server = await start(t)
  await fillDay(server, TODAY)
  const summary = makeBlock(server.phone, { day: TODAY, kind: "summary", series: SUMMARIES })
  assert.deepEqual(await server.results([summary]), ["stored"])
  // What a switch leaves: the new phone's blocks beside the old phone's, which it can't replace.
  const newIdentity = randomBytes(16)
  const newPhoneBlock = async (summary: boolean) => {
    const hash = randomBytes(32)
    await server.superuser.query(
      `insert into blocks (user_id, household_id, day, device_identity, series, first, last, summary, hash, block)
       select user_id, household_id, day, $3, series, first, last, summary, $1, block
       from blocks where summary = $2 and device_identity = decode($4, 'base64')`,
      [hash, summary, newIdentity, server.phone.device]
    )
    return hash.toString("base64")
  }
  const year = async () =>
    (await browse(server, `/api/days?from=${TODAY}&to=${TODAY}&summary=true`))
      .json()
      .days[0].inventory.map((entry: { hash: string }) => entry.hash)
      .toSorted()
  const oldSummary = hashOf(summary).toString("base64")

  const points = await newPhoneBlock(false)
  assert.deepEqual(await year(), [oldSummary, points].toSorted())
  const newSummary = await newPhoneBlock(true)
  assert.deepEqual(await year(), [oldSummary, newSummary].toSorted())
})
