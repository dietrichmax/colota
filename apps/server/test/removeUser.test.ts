import assert from "node:assert/strict"
import { type TestContext, test } from "node:test"
import type { Pool } from "pg"
import { runAdminCommand, USAGE } from "../src/adminCommand.ts"
import { readSettings } from "../src/settings.ts"
import { anna, waitingFor } from "./phone.ts"
import { wholeHistory } from "./wholeHistory.ts"

/** Anna has rows in nearly every table, so Ben becomes the admin and she can be removed. */
async function annaAsUser(t: TestContext) {
  const history = await wholeHistory(t)
  const { app, pool, superuser } = history.server
  const { rows } = await superuser.query<{ id: string }>("select id from users where email = $1", [anna.email])
  await superuser.query("update users set role = case when id = $1 then 'user' else 'admin' end", [rows[0].id])
  const run = (...args: string[]) => runAdminCommand(pool, ["remove-user", ...args], readSettings({}))
  const statusOf = async (session: string) =>
    (await app.inject({ url: "/api/me", cookies: { "__Host-session": session } })).statusCode
  return { ...history, superuser, id: rows[0].id, run, statusOf }
}

/** How many rows each table holds for the user, or for everyone else. */
async function rowsOf(superuser: Pool, id: string, whose: "=" | "<>") {
  const { rows: tables } = await superuser.query<{ name: string }>(
    `select table_name as name from information_schema.columns
     where table_schema = 'public' and column_name = 'user_id' order by table_name`
  )
  const counts: Record<string, number> = {}
  for (const { name } of tables) {
    const { rows } = await superuser.query(`select count(*)::int as n from ${name} where user_id ${whose} $1`, [id])
    if (rows[0].n) counts[name] = rows[0].n
  }
  return counts
}

test("removing a user first only says what would go, and with --yes leaves nothing of theirs", async (t) => {
  const { server, superuser, id, run, statusOf, bensChangedSession } = await annaAsUser(t)
  const before = await rowsOf(superuser, id, "=")
  const others = await rowsOf(superuser, id, "<>")
  for (const table of ["blocks", "devices", "live_links", "photos", "sessions"]) assert.ok(before[table], table)

  const asked = await run("ANNA@example.com")
  const days = new Set(
    (await superuser.query("select day from blocks where user_id = $1", [id])).rows.map((row) => row.day)
  )
  const holds = `Anna (anna@example.com) with ${days.size} days of history and ${before.devices} phone`
  assert.ok(asked.startsWith(`This would remove ${holds}`), asked)
  assert.match(asked, /remove-user 'anna@example\.com' --yes$/)
  assert.deepEqual(await rowsOf(superuser, id, "="), before)

  assert.ok((await run(anna.email, "--yes")).startsWith(`Removed ${holds}`))

  assert.deepEqual(await rowsOf(superuser, id, "="), {})
  assert.equal((await superuser.query("select 1 from live_blocks")).rowCount, 0)
  assert.equal(await statusOf(server.session), 401)
  assert.deepEqual(await rowsOf(superuser, id, "<>"), others)
  assert.equal(await statusOf(bensChangedSession), 200)
  await assert.rejects(run(anna.email), /No account has the email anna@example\.com/)
})

test("the phone of a removed user gets 401, which tells the app that the server no longer knows it", async (t) => {
  const { server, run, nextToken } = await annaAsUser(t)
  const account = () => server.app.inject({ url: "/v1/account", headers: { authorization: `Bearer ${nextToken}` } })
  assert.equal((await account()).statusCode, 200)

  await run(anna.email, "--yes")

  assert.equal((await account()).statusCode, 401)
})

test("removing a user waits for an upload that is under way without holding what it needs", async (t) => {
  const { superuser, id, run } = await annaAsUser(t)
  const upload = await superuser.connect()
  try {
    await upload.query("begin")
    await upload.query("select 1 from account_keys where user_id = $1 for update", [id])
    const removed = run(anna.email, "--yes")
    await waitingFor(superuser, "%from account_keys%")

    // Storing a block locks its user like this, and with the removal ahead of it both would wait for each other.
    await upload.query("select 1 from users where id = $1 for key share nowait", [id])
    await upload.query("commit")

    assert.match(await removed, /^Removed/)
  } finally {
    upload.release()
  }
})

test("the admin can't be removed, since nobody else could manage the server", async (t) => {
  const { superuser, run } = await annaAsUser(t)
  const { rows } = await superuser.query("select id, email from users where role = 'admin'")

  for (const yes of [[], ["--yes"]]) await assert.rejects(run(rows[0].email, ...yes), /is an admin/)

  assert.equal((await superuser.query("select 1 from users where id = $1", [rows[0].id])).rowCount, 1)
})

test("a mistyped --yes removes nobody", async (t) => {
  const { superuser, id, run } = await annaAsUser(t)

  for (const args of [[], [anna.email, "-y"], [anna.email, "--yes", "extra"], ["--yes", anna.email]]) {
    await assert.rejects(run(...args), { message: USAGE })
  }

  assert.equal((await superuser.query("select 1 from users where id = $1", [id])).rowCount, 1)
})
