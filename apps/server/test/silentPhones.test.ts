import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { test } from "node:test"
import { setImmediate } from "node:timers/promises"
import { inScope } from "../src/db/database.ts"
import { countSessionRead } from "../src/http/limits.ts"
import { type Mail, silentPhoneMail } from "../src/mail/mail.ts"
import { afterAWholeInterval, mailSilentPhones } from "../src/devices/silentPhones.ts"
import { loginKey } from "./loginKey.ts"
import { anna, newPhone, start } from "./phone.ts"

const URL = "https://colota.example.com"
const SUBJECT = "A phone stopped sending to your Colota Server"

async function withMail(t: Parameters<typeof start>[0]) {
  const sent: Mail[] = []
  const mailer = { send: async (mail: Mail) => void sent.push(mail), verify: async () => {} }
  const server = await start(t, undefined, newPhone(), mailer)
  const { rows } = await server.superuser.query("select id from devices where name = 'Pixel 7'")
  const id: string = rows[0].id
  const setMail = (on: boolean, session = server.session) =>
    server.app.inject({
      method: "PATCH",
      url: `/api/devices/${id}`,
      cookies: { "__Host-session": session },
      payload: { mailWhenSilent: on }
    })
  // Moves the device's times back, as if that many hours had passed since.
  const later = (hours: number) =>
    server.superuser.query(
      `update devices set created_at = created_at - make_interval(hours => $1),
         last_used_at = last_used_at - make_interval(hours => $1),
         mailed_silence = mailed_silence - make_interval(hours => $1)`,
      [hours]
    )
  const contact = async () => {
    const res = await server.app.inject({ url: "/v1/device", headers: { authorization: `Bearer ${server.token}` } })
    assert.equal(res.statusCode, 200)
  }
  const sweep = async () => {
    await mailSilentPhones(server.pool, mailer, URL)
    await setImmediate()
    return sent.filter((mail) => mail.subject === SUBJECT)
  }
  return { ...server, setMail, later, contact, sweep }
}

test("a phone that sends nothing for 24 hours mails its owner once, and again only after it was back", async (t) => {
  const server = await withMail(t)
  assert.equal((await server.setMail(true)).statusCode, 204)
  await server.later(25)

  assert.deepEqual(
    (await server.sweep()).map((mail) => mail.to),
    [anna.email]
  )
  assert.equal((await server.sweep()).length, 1, "one mail per silence, not one per sweep")

  await server.contact()
  assert.equal((await server.sweep()).length, 1, "a phone that just reached the server isn't silent")
  await server.later(25)
  assert.equal((await server.sweep()).length, 2)
})

/**
 * A second household, which only the database can create, with one phone of each kind: silent and asked for the mail,
 * silent without asking and asked but in contact. Run after `later`, which moves every phone's times.
 */
async function otherHousehold(server: Awaited<ReturnType<typeof withMail>>) {
  const household = randomUUID()
  const [carl, dora] = [randomUUID(), randomUUID()]
  await server.superuser.query("insert into households (id) values ($1)", [household])
  await server.superuser.query(
    `insert into users (id, household_id, name, email, password_hash, role)
     values ($1, $3, 'Carl', 'carl@example.com', 'unused', 'admin'), ($2, $3, 'Dora', 'dora@example.com', 'unused', 'user')`,
    [carl, dora, household]
  )
  const phone = (name: string, user: string, ask: boolean, lastContact: string) =>
    server.superuser.query(
      `insert into devices (id, token_hash, household_id, user_id, name, mail_when_silent, last_used_at)
       values ($1, $2, $3, $4, $5, $6, now() - $7::interval)`,
      [randomUUID(), randomBytes(32), household, user, name, ask, lastContact]
    )
  await phone("Fairphone", carl, true, "2 days")
  await phone("Old phone", dora, false, "2 days")
  await phone("Tablet", dora, true, "1 hour")
}

test("the sweep mails the silent phones of every household, since it runs for the whole server", async (t) => {
  const server = await withMail(t)
  await server.setMail(true)
  await server.later(25)
  await otherHousehold(server)

  assert.deepEqual((await server.sweep()).map((mail) => mail.to).sort(), [anna.email, "carl@example.com"])
})

test("the sweep's scope shows only silent phones that asked for the mail and their owners", async (t) => {
  const server = await withMail(t)
  await server.setMail(true)
  await server.later(25)
  await otherHousehold(server)

  const seen = await inScope(server.pool, "silence_sweep", "on", async (client) => ({
    devices: (await client.query("select name from devices order by name")).rows.map((row) => row.name),
    users: (await client.query("select email from users order by email")).rows.map((row) => row.email),
    updated: (await client.query("update devices set name = name")).rowCount,
    sessions: (await client.query("select 1 from sessions")).rowCount,
    blocks: (await client.query("select 1 from blocks")).rowCount
  }))

  assert.deepEqual(seen, {
    devices: ["Fairphone", "Pixel 7"],
    users: [anna.email, "carl@example.com"],
    updated: 2,
    sessions: 0,
    blocks: 0
  })
})

test("a phone that didn't ask or reached the server within 24 hours mails nobody", async (t) => {
  const server = await withMail(t)
  await server.later(48)
  assert.deepEqual(await server.sweep(), [], "the owner didn't ask")

  await server.setMail(true)
  await server.contact()
  await server.later(23)
  assert.deepEqual(await server.sweep(), [])
})

test("turning the mail off before the sweep sends nothing", async (t) => {
  const server = await withMail(t)
  await server.setMail(true)
  await server.later(25)
  await server.setMail(false)

  assert.deepEqual(await server.sweep(), [])
})

test("the mail names the phone and its last contact and says where to turn it off", () => {
  const at = new Date(Date.UTC(2026, 11, 11, 14, 5))

  assert.equal(
    silentPhoneMail(anna.email, "Pixel 7", at, URL).text,
    "A phone last reached your Colota Server on 11 Dec 2026, 14:05 UTC and has sent nothing since.\n\n" +
      "Its name: Pixel 7\n\n" +
      "If it should be recording, open Colota on it and check that tracking is on and that it is online. " +
      `To stop these emails, turn them off in ${URL}, Settings › Phones.\n`
  )
})

test("the device list shows the choice, and only the phone's owner changes it", async (t) => {
  const server = await withMail(t)
  await server.setMail(true)
  const listed = await server.app.inject({ url: "/api/devices", cookies: { "__Host-session": server.session } })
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
  const bensSession = accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value

  assert.deepEqual(
    listed.json().map((device: { mailWhenSilent: boolean }) => device.mailWhenSilent),
    [true]
  )
  assert.equal((await server.setMail(false, bensSession)).statusCode, 404)
  const { rows } = await server.superuser.query("select mail_when_silent from devices")
  assert.deepEqual(rows, [{ mail_when_silent: true }])
})

test("the browser learns whether the server sends mail, so it offers the choice only then", async (t) => {
  const server = await withMail(t)
  const me = await server.app.inject({ url: "/api/me", cookies: { "__Host-session": server.session } })

  assert.equal(me.json().sendsMail, true)
})

test("changing the choice counts against the session's limit", async (t) => {
  const server = await withMail(t)
  const { rows: users } = await server.superuser.query("select id from users")
  await assert.rejects(async () => {
    for (;;) await countSessionRead(server.pool, users[0].id)
  })

  assert.equal((await server.setMail(true)).statusCode, 429)
})

test("the sweep waits a whole interval after a start or an outage, so phones reach the server again first", async () => {
  const ticksThatSweep = async (answers: boolean[]) => {
    const swept: number[] = []
    let tick = 0
    const next = afterAWholeInterval(
      async () => answers[tick],
      async () => void swept.push(tick)
    )
    for (; tick < answers.length; tick++) await next()
    return swept
  }

  assert.deepEqual(await ticksThatSweep([true, true, true]), [1, 2], "not at the first tick after a start")
  assert.deepEqual(await ticksThatSweep([true, false, true, true]), [3], "not at the first tick after an outage")
  assert.deepEqual(await ticksThatSweep([false, false]), [])
})
