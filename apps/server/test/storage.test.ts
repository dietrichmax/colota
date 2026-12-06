import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test } from "node:test"
import { countSessionRead } from "../src/limits.ts"
import { loginKey } from "./loginKey.ts"
import { makeBlock, start, TODAY } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const storage = (server: Server, session: string | null = server.session) =>
  server.app.inject({ url: "/api/storage", cookies: session ? { "__Host-session": session } : undefined })

/** Uploads a day's key copies and one block, and returns every byte that was stored. */
async function fillDay(server: Server, day: number, size: number) {
  const key = randomBytes(16).toString("base64")
  const copies = server.copies(key, day)
  await server.send({ keyCopies: copies })
  const block = makeBlock(server.phone, { day, key, first: 1, size })
  assert.deepEqual(await server.results([block]), ["stored"])
  return [...copies, block].reduce((sum, bytes) => sum + bytes.length, 0)
}

async function inviteBen(server: Server) {
  const invite = await server.app.inject({
    method: "POST",
    url: "/api/invites",
    cookies: { "__Host-session": server.session }
  })
  const accepted = await server.app.inject({
    method: "POST",
    url: "/api/invites/accept",
    payload: {
      token: invite.json().token,
      name: "Ben",
      email: "ben@example.com",
      password: loginKey("ben's long password")
    }
  })
  return accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value
}

test("the space shown is what the upload limit counts, so a user sees how close they are to it", async (t) => {
  const server = await start(t, { COLOTA_USER_STORAGE_MB: "1" })
  const stored = (await fillDay(server, TODAY, 400)) + (await fillDay(server, TODAY - 2, 900))

  const answer = (await storage(server)).json()

  assert.equal(answer.used, stored)
  assert.equal(answer.days, 2)
  assert.equal(answer.limit, 1024 * 1024)
})

test("without COLOTA_USER_STORAGE_MB there is no limit to show", async (t) => {
  const server = await start(t)

  assert.equal((await storage(server)).json().limit, null)
})

test("an admin sees every user of the household and the database, a user only their own space", async (t) => {
  const server = await start(t)
  const stored = await fillDay(server, TODAY, 400)
  const ben = await inviteBen(server)

  const own = (await storage(server, ben)).json()
  const { household } = (await storage(server)).json()

  assert.deepEqual(own, { used: 0, days: 0, limit: null, household: null })
  assert.deepEqual(
    household.users.map(({ email, used, days }: { email: string; used: number; days: number }) => [email, used, days]),
    [
      ["anna@example.com", stored, 1],
      ["ben@example.com", 0, 0]
    ]
  )
  assert.ok(household.database > stored)
})

test("storage needs a session and counts against the browser's read limit", async (t) => {
  const server = await start(t)
  const { rows } = await server.superuser.query("select id from users")

  assert.equal((await storage(server, null)).statusCode, 401)
  await assert.rejects(async () => {
    for (;;) await countSessionRead(server.pool, rows[0].id)
  })
  assert.equal((await storage(server)).statusCode, 429)
})
