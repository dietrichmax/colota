import assert from "node:assert/strict"
import { test } from "node:test"
import { countSessionRead } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { makeBlock, start, TODAY } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const storage = (server: Server, session: string | null = server.session) =>
  server.app.inject({ url: "/api/storage", cookies: session ? { "__Host-session": session } : undefined })

/** Uploads one block for the day and returns its size, which is everything stored for it. */
async function fillDay(server: Server, day: number, size: number) {
  const block = makeBlock(server.phone, { day, first: 1, size })
  assert.deepEqual(await server.results([block]), ["stored"])
  return block.length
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

test("without COLOTA_USER_STORAGE_MB a user still has a limit", async (t) => {
  const server = await start(t)

  assert.equal((await storage(server)).json().limit, 10 * 1024 ** 3)
})

test("an admin sees what every user of the household takes, a user only their own space", async (t) => {
  const server = await start(t)
  const stored = await fillDay(server, TODAY, 400)
  const ben = await inviteBen(server)

  const own = (await storage(server, ben)).json()
  const { household } = (await storage(server)).json()

  assert.deepEqual(own, { used: 0, days: 0, limit: 10 * 1024 ** 3, household: null, disks: null })
  const listed = await server.app.inject({ url: "/api/users", cookies: { "__Host-session": server.session } })
  const users: { id: string; email: string }[] = listed.json()
  const idOf = (email: string) => users.find((user) => user.email === email)!.id
  const expected = { [idOf("anna@example.com")]: stored, [idOf("ben@example.com")]: 0 }
  assert.deepEqual(
    Object.fromEntries(household.map(({ id, used }: { id: string; used: number }) => [id, used])),
    expected
  )
})

test("only an admin sees how full the server's disk is", async (t) => {
  const server = await start(t, { COLOTA_BACKUP_DIR: "/" })
  const ben = await inviteBen(server)

  const { disks } = (await storage(server)).json()

  assert.ok(disks.server.used > 0 && disks.server.used <= disks.server.total)
  assert.equal(disks.backups, null, "the backups are on the same disk")
  assert.equal((await storage(server, ben)).json().disks, null)
})

test("a missing backup folder leaves its disk out and the rest readable", async (t) => {
  const server = await start(t, { COLOTA_BACKUP_DIR: "/nowhere/backups" })

  const answer = await storage(server)

  assert.equal(answer.statusCode, 200)
  assert.equal(answer.json().disks.backups, null)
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
