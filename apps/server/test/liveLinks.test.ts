import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { restoreBackup } from "../src/backups/restoreBackup.ts"
import { writeBackup } from "../src/backups/writeBackup.ts"
import { countLiveRead, countSessionRead, countUpload } from "../src/http/limits.ts"
import { deleteEndedLiveLinks } from "../src/liveLinks/liveLinks.ts"
import { loginKey } from "./loginKey.ts"
import { makeLiveBlock as liveBlock, start, TODAY } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

function phone(server: Server, token = server.token) {
  const call = (method: "GET" | "POST" | "DELETE", url: string, payload?: object) =>
    server.app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } })
  return {
    create: (hours = 8) => call("POST", "/v1/live-links", { hours }),
    send: (id: string, blocks: Buffer[]) =>
      call("POST", `/v1/live-links/${id}/blocks`, { blocks: blocks.map((block) => block.toString("base64")) }),
    end: (id: string) => call("DELETE", `/v1/live-links/${id}`)
  }
}

function browser(server: Server, session = server.session) {
  const cookies = { "__Host-session": session }
  return {
    list: () => server.app.inject({ method: "GET", url: "/api/live-links", cookies }),
    end: (id: string) => server.app.inject({ method: "DELETE", url: `/api/live-links/${id}`, cookies })
  }
}

/** A viewer has only the link: no session, no device token. */
const view = (server: Server, id: string, after?: number) =>
  server.app.inject({ method: "GET", url: `/api/live/${id}${after === undefined ? "" : `?after=${after}`}` })

async function newLink(server: Server, token?: string): Promise<string> {
  const res = await phone(server, token).create()
  assert.equal(res.statusCode, 201, res.body)
  return res.json().id
}

const results = (res: { json: () => { blocks: { result: string }[] } }) =>
  res.json().blocks.map((block) => block.result)

/** Stores a block as it stands, past the upload checks, for sizes no upload could reach in a test. */
async function storeRaw(server: Server, id: string, number: number, size: number) {
  const { rows } = await server.superuser.query("select household_id from live_links where id = $1", [
    Buffer.from(id, "base64url")
  ])
  await server.superuser.query(
    "insert into live_blocks (link_id, household_id, number, hash, block) values ($1, $2, $3, $4, $5)",
    [Buffer.from(id, "base64url"), rows[0].household_id, number, randomBytes(32), Buffer.alloc(size)]
  )
}

const endNow = (server: Server, id: string) =>
  server.superuser.query("update live_links set ends_at = now() - interval '1 second' where id = $1", [
    Buffer.from(id, "base64url")
  ])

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

test("whoever holds a link sees its blocks in the order the phone sent them, without an account", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  const [first, second] = [liveBlock(id), liveBlock(id)]

  assert.deepEqual(results(await phone(server).send(id, [first])), ["stored"])
  assert.deepEqual(results(await phone(server).send(id, [second])), ["stored"])

  const all = await view(server, id)
  assert.equal(all.statusCode, 200, all.body)
  assert.deepEqual(
    all.json().blocks.map((block: { block: string }) => block.block),
    [first, second].map((block) => block.toString("base64"))
  )
  assert.equal(all.json().more, false)
  // A page that polls asks only for what came after the last block it has.
  assert.deepEqual(
    (await view(server, id, 1)).json().blocks.map((block: { number: number }) => block.number),
    [2]
  )
})

test("a link ends after 1, 8 or 24 hours, so no link shares a location without an end", async (t) => {
  const server = await start(t)

  const res = await phone(server).create(24)
  assert.equal(res.statusCode, 201, res.body)
  const hours = (Date.parse(res.json().endsAt) - Date.parse(res.json().createdAt)) / 3_600_000
  assert.equal(hours, 24)
  assert.equal((await phone(server).create(2)).statusCode, 400)
  assert.equal((await phone(server).create(48)).statusCode, 400)
})

test("a retried upload is kept once, so a lost answer doesn't show a point twice", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  const block = liveBlock(id)

  await phone(server).send(id, [block])
  assert.deepEqual(results(await phone(server).send(id, [block])), ["already_stored"])
  assert.equal((await view(server, id)).json().blocks.length, 1)
})

test("a block names its link, so one sealed for another link is refused", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  const other = await newLink(server)

  assert.deepEqual(results(await phone(server).send(id, [liveBlock(other)])), ["invalid"])
  assert.equal((await view(server, id)).json().blocks.length, 0)
})

test("a block from before the link or far off the server's clock is refused, so the page shows the link's time only", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  const now = Math.floor(Date.now() / 1000)

  const refused = [
    liveBlock(id, { day: TODAY - 2 }),
    liveBlock(id, { day: TODAY + 2 }),
    liveBlock(id, { sealed: now - 2 * 86_400 }),
    liveBlock(id, { sealed: now + 2 * 86_400 })
  ]
  assert.deepEqual(
    results(await phone(server).send(id, refused)),
    refused.map(() => "out_of_range")
  )
  // The last fix before the link may lie in the UTC day before.
  assert.deepEqual(results(await phone(server).send(id, [liveBlock(id, { day: TODAY - 1 })])), ["stored"])
})

test("only the phone that created a link feeds it and ends it", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  const second = await server.pairPhone("Pixel 8")

  assert.equal((await phone(server, second).send(id, [liveBlock(id)])).statusCode, 404)
  assert.equal((await phone(server, second).end(id)).statusCode, 404)
  assert.deepEqual(results(await phone(server).send(id, [liveBlock(id)])), ["stored"])
})

test("an ended link shows nothing, even before the cleanup deletes its points", async (t) => {
  const server = await start(t)
  const ended = await newLink(server)
  const running = await newLink(server)
  await phone(server).send(ended, [liveBlock(ended)])
  await phone(server).send(running, [liveBlock(running)])
  await endNow(server, ended)

  assert.equal((await view(server, ended)).statusCode, 404)
  assert.equal((await phone(server).send(ended, [liveBlock(ended)])).statusCode, 404)

  await deleteEndedLiveLinks(server.pool)
  const { rows } = await server.superuser.query("select link_id from live_blocks")
  assert.deepEqual(
    rows.map((row) => row.link_id.toString("base64url")),
    [running]
  )
})

test("a page holds up to 2 MiB and at least one block, so a viewer loads a long link in steps", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  for (const number of [1, 2, 3]) await storeRaw(server, id, number, 1024 * 1024)

  const numbers = (res: { json: () => { blocks: { number: number }[] } }) => res.json().blocks.map((b) => b.number)
  const first = await view(server, id)
  assert.deepEqual([numbers(first), first.json().more], [[1, 2], true])
  const rest = await view(server, id, 2)
  assert.deepEqual([numbers(rest), rest.json().more], [[3], false])
})

test("ending a link in the browser deletes its points at once", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  await phone(server).send(id, [liveBlock(id)])

  const listed = (await browser(server).list()).json()
  assert.deepEqual(
    listed.map((link: { id: string; device: string }) => [link.id, link.device]),
    [[id, "Pixel 7"]]
  )
  assert.equal((await browser(server).end(id)).statusCode, 204)
  assert.equal((await view(server, id)).statusCode, 404)
  assert.equal((await server.superuser.query("select 1 from live_blocks")).rowCount, 0)
  assert.equal((await browser(server).end(id)).statusCode, 404)
})

test("a restore ends every live link, so one its user ended since the backup doesn't show their location again", async (t) => {
  const server = await start(t)
  const dir = await mkdtemp(join(tmpdir(), "colota-live-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const [ended, running] = [await newLink(server), await newLink(server)]
  for (const id of [ended, running]) {
    assert.deepEqual(results(await phone(server).send(id, [liveBlock(id)])), ["stored"])
  }
  const file = await writeBackup(server.pool, dir, "by-hand")
  assert.equal((await phone(server).end(ended)).statusCode, 204)

  await restoreBackup(server.pool, file)

  assert.equal((await view(server, ended)).statusCode, 404)
  // Kept, it would lack the points sent since the backup. The phone stops sharing once its link answers 404.
  assert.equal((await phone(server).send(running, [liveBlock(running)])).statusCode, 404)
  assert.deepEqual((await browser(server).list()).json(), [])
  assert.equal((await server.superuser.query("select 1 from live_blocks")).rowCount, 0)
})

test("removing the phone ends its links, since nothing would feed them", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  await phone(server).send(id, [liveBlock(id)])

  assert.equal((await server.remove()).statusCode, 204)
  assert.equal((await view(server, id)).statusCode, 404)
  assert.equal((await server.superuser.query("select 1 from live_blocks")).rowCount, 0)
})

test("a user runs at most three links across their phones, and an ended one makes room", async (t) => {
  const server = await start(t)
  const ids = [await newLink(server), await newLink(server), await newLink(server)]
  const second = await server.pairPhone("Pixel 8")

  assert.equal((await phone(server, second).create()).statusCode, 409)
  await endNow(server, ids[0])
  assert.equal((await phone(server, second).create()).statusCode, 201)
})

test("another user of the household neither sees nor ends a link", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  const ben = await inviteBen(server)

  assert.deepEqual((await browser(server, ben).list()).json(), [])
  assert.equal((await browser(server, ben).end(id)).statusCode, 404)
  assert.equal((await view(server, id)).statusCode, 200)
})

test("a link holds at most 8 MiB in blocks of 2 MiB, so a stolen phone token can't fill the disk through it", async (t) => {
  const server = await start(t)
  const id = await newLink(server)

  assert.deepEqual(results(await phone(server).send(id, [liveBlock(id, { size: 2 * 1024 * 1024 })])), ["too_big"])
  await storeRaw(server, id, 1, 8 * 1024 * 1024 - 100)
  assert.deepEqual(results(await phone(server).send(id, [liveBlock(id)])), ["over_quota"])
})

test("a viewer's network reads 300 times in 15 minutes, guesses included", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  await assert.rejects(async () => {
    for (;;) await countLiveRead(server.pool, "127.0.0.1")
  })

  assert.equal((await view(server, id)).statusCode, 429)
  assert.equal((await view(server, "A".repeat(22))).statusCode, 429)
  assert.equal((await view(server, "x")).statusCode, 429)
})

test("the phone's and the browser's link routes count against their limits", async (t) => {
  const server = await start(t)
  const id = await newLink(server)
  const { rows: users } = await server.superuser.query("select id from users")
  const { rows: devices } = await server.superuser.query("select id from devices")
  await assert.rejects(async () => {
    for (;;) await countUpload(server.pool, devices[0].id)
  })
  await assert.rejects(async () => {
    for (;;) await countSessionRead(server.pool, users[0].id)
  })

  assert.equal((await phone(server).create()).statusCode, 429)
  assert.equal((await phone(server).send(id, [liveBlock(id)])).statusCode, 429)
  assert.equal((await phone(server).end(id)).statusCode, 429)
  assert.equal((await browser(server).list()).statusCode, 429)
  assert.equal((await browser(server).end(id)).statusCode, 429)
})
