import assert from "node:assert/strict"
import { test } from "node:test"
import { countUpload } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { anna, makeBlock, nextPhone, type Phone, start, TODAY, waitingFor } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const as = (token: string) => ({ authorization: `Bearer ${token}` })

/** What the old phone recorded: two blocks today and one yesterday. */
async function record(server: Server) {
  await server.send([
    makeBlock(server.phone, { day: TODAY, first: 1 }),
    makeBlock(server.phone, { day: TODAY, first: 2 }),
    makeBlock(server.phone, { day: TODAY - 1 })
  ])
}

async function newDevice(server: Server, name = "New phone") {
  const token = await server.pairPhone(name)
  const switchTo = (phone: Phone, password = anna.password) =>
    server.app.inject({
      method: "POST",
      url: "/v1/account/switch",
      headers: as(token),
      payload: { password, device: phone.device }
    })
  return { token, switchTo }
}

const devicesOf = async (server: Server) =>
  (await server.superuser.query("select name from devices order by created_at")).rows.map((row) => row.name)

test("a newly paired phone takes over with the password: the old phone is gone, the new one records and reads", async (t) => {
  const server = await start(t)
  await record(server)
  const phone = nextPhone(server.phone)
  const { token, switchTo } = await newDevice(server)

  assert.equal((await switchTo(phone)).statusCode, 201)

  // A stolen old phone can neither upload nor read.
  assert.equal((await server.app.inject({ url: "/v1/device", headers: as(server.token) })).statusCode, 401)
  assert.deepEqual(await server.results([makeBlock(phone, { first: 1 })], token), ["stored"])
  const days = (
    await server.app.inject({ url: `/v1/days?from=${TODAY - 1}&to=${TODAY}&blocks=true`, headers: as(token) })
  ).json()
  const today = days.days[1].inventory.map((block: { device: string }) => block.device)
  assert.deepEqual(today.sort(), [server.phone.device, server.phone.device, phone.device].sort())
})

test("a resend after a lost answer succeeds, and a later new phone takes over from the one before", async (t) => {
  const server = await start(t)
  await record(server)
  const phone = nextPhone(server.phone)
  const first = await newDevice(server)
  const second = await newDevice(server, "Another phone")

  assert.equal((await first.switchTo(phone)).statusCode, 201)
  assert.equal((await first.switchTo(phone)).statusCode, 200)
  // Another phone can't take the recording phone's ID.
  assert.equal((await second.switchTo(phone)).statusCode, 409)
  assert.equal((await second.switchTo(nextPhone(phone))).statusCode, 201)

  assert.equal((await server.app.inject({ url: "/v1/device", headers: as(first.token) })).statusCode, 401)
  assert.deepEqual(await devicesOf(server), ["Another phone"])
})

test("the next switch keeps the blocks of both earlier phones and removes only the phone before", async (t) => {
  const server = await start(t)
  await record(server)
  const second = nextPhone(server.phone)
  const secondDevice = await newDevice(server)
  await secondDevice.switchTo(second)
  await server.send([makeBlock(second, { first: 1 })], secondDevice.token)
  const third = await newDevice(server, "Third phone")

  assert.equal((await third.switchTo(nextPhone(second))).statusCode, 201)

  const phones = await server.superuser.query(`select distinct device_identity from blocks where day = ${TODAY}`)
  assert.equal(phones.rowCount, 2)
  assert.deepEqual(await devicesOf(server), ["Third phone"])
})

test("a wrong password changes nothing, and the old phone keeps recording", async (t) => {
  const server = await start(t)
  await record(server)
  const { switchTo } = await newDevice(server)

  assert.equal((await switchTo(nextPhone(server.phone), loginKey("wrong horse"))).statusCode, 403)

  assert.deepEqual(await server.results([makeBlock(server.phone, { first: 9 })]), ["stored"])
  assert.deepEqual(await devicesOf(server), ["Pixel 7", "New phone"])
})

test("wrong passwords for a switch count like wrong logins, so a stolen token can't guess its way to recording", async (t) => {
  const server = await start(t)
  const { switchTo } = await newDevice(server)

  for (let i = 0; i < 10; i++) {
    assert.equal((await switchTo(nextPhone(server.phone), loginKey(`guess ${i}`))).statusCode, 403)
  }
  assert.equal((await switchTo(nextPhone(server.phone))).statusCode, 429)
  assert.deepEqual(await devicesOf(server), ["Pixel 7", "New phone"])
})

test("a password reset during the check refuses the switch, so the old password can't take over after it", async (t) => {
  const server = await start(t)
  const { switchTo } = await newDevice(server)
  const blocker = await server.superuser.connect()
  let switched
  try {
    await blocker.query("begin")
    await blocker.query("lock table account_keys in exclusive mode")
    switched = switchTo(nextPhone(server.phone))
    await waitingFor(server.superuser, "%from account_keys where user_id = $1 for update%")
    await blocker.query("update users set password_hash = 'changed' where email = $1", [anna.email])
    await blocker.query("commit")
  } finally {
    blocker.release()
  }

  assert.equal((await switched).statusCode, 409)
  assert.deepEqual(await devicesOf(server), ["Pixel 7", "New phone"])
})

test("only a newly paired phone can switch, with a 16-byte phone ID, on an account with keys", async (t) => {
  const server = await start(t)
  const switched = await server.app.inject({
    method: "POST",
    url: "/v1/account/switch",
    headers: as(server.token),
    payload: { password: anna.password, device: nextPhone(server.phone).device }
  })
  assert.equal(switched.statusCode, 403)

  const { token, switchTo } = await newDevice(server)
  const send = (device: string) =>
    server.app.inject({
      method: "POST",
      url: "/v1/account/switch",
      headers: as(token),
      payload: { password: anna.password, device }
    })
  assert.equal((await send("AAAA")).statusCode, 400)
  await server.superuser.query("delete from account_keys")
  assert.equal((await switchTo(nextPhone(server.phone))).statusCode, 404)
})

test("a switch counts against the device's upload limit before any work", async (t) => {
  const server = await start(t)
  const { switchTo } = await newDevice(server)
  const { rows } = await server.superuser.query("select id from devices where name = 'New phone'")
  await assert.rejects(async () => {
    for (;;) await countUpload(server.pool, rows[0].id)
  })

  assert.equal((await switchTo(nextPhone(server.phone))).statusCode, 429)
})

test("an upload by the old phone that arrives during the switch waits for it and is then refused", async (t) => {
  const server = await start(t)
  await record(server)
  const { switchTo } = await newDevice(server)
  const holder = await server.superuser.connect()
  await holder.query("begin")
  await holder.query("select 1 from account_keys for update")

  const switching = switchTo(nextPhone(server.phone))
  await waitingFor(server.superuser, "select device_identity from account_keys%")
  const uploading = server.upload({ blocks: [makeBlock(server.phone, { first: 9 }).toString("base64")] })
  await waitingFor(server.superuser, "%for key share of d%")
  await holder.query("commit")
  holder.release()

  assert.equal((await switching).statusCode, 201)
  assert.equal((await uploading).statusCode, 403)
  assert.equal((await server.superuser.query("select 1 from blocks")).rowCount, 3)
})

test("the app may remove the lost phone first, then switch", async (t) => {
  const server = await start(t)
  await record(server)
  const { switchTo } = await newDevice(server)

  assert.equal((await server.remove()).statusCode, 204)
  assert.equal((await switchTo(nextPhone(server.phone))).statusCode, 201)

  assert.equal((await server.superuser.query("select 1 from blocks")).rowCount, 3)
})

test("a resend or another phone arriving during a switch waits for it and gets the right answer", async (t) => {
  const server = await start(t)
  await record(server)
  const phone = nextPhone(server.phone)
  const first = await newDevice(server)
  const second = await newDevice(server, "Another phone")
  const holder = await server.superuser.connect()

  // A running switch holds the account; three requests queue up behind it.
  await holder.query("begin")
  await holder.query("select 1 from account_keys for update")
  const switched = first.switchTo(phone)
  await waitingFor(server.superuser, "select device_identity from account_keys%")
  const resent = first.switchTo(phone)
  await waitingFor(server.superuser, "select device_identity from account_keys%", 2)
  const other = second.switchTo(nextPhone(phone))
  await waitingFor(server.superuser, "select device_identity from account_keys%", 3)
  await holder.query("commit")
  holder.release()

  assert.deepEqual([(await switched).statusCode, (await resent).statusCode, (await other).statusCode], [201, 200, 201])
  assert.deepEqual(await devicesOf(server), ["Another phone"])
})
