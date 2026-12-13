import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test, type TestContext } from "node:test"
import { countUpload } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import { anna, start, waitingFor } from "./phone.ts"

const WRAPPED = randomBytes(60).toString("base64")

async function wrapping(t: TestContext) {
  const server = await start(t)
  const store = (payload: object, token = server.token) =>
    server.app.inject({
      method: "PUT",
      url: "/v1/account/wrapped-key",
      headers: { authorization: `Bearer ${token}` },
      payload
    })
  const unlock = (password: string, session = server.session) =>
    server.app.inject({
      method: "POST",
      url: "/api/account/wrapped-key",
      cookies: { "__Host-session": session },
      payload: { password }
    })
  return { ...server, store, unlock }
}

test("the recording phone stores the wrapped key, and the browser gets it back with the password", async (t) => {
  const { app, session, store, unlock, phone } = await wrapping(t)
  const unlockable = async () =>
    (await app.inject({ url: "/api/account", cookies: { "__Host-session": session } })).json().unlockable
  assert.equal((await unlock(anna.password)).statusCode, 404)
  assert.equal(await unlockable(), false)

  assert.equal((await store({ password: anna.password, wrappedKey: WRAPPED })).statusCode, 204)
  assert.equal(await unlockable(), true)

  const unlocked = await unlock(anna.password)
  assert.equal(unlocked.statusCode, 200)
  assert.deepEqual(unlocked.json(), { account: phone.account, wrappedKey: WRAPPED })
})

test("a session alone or a wrong password gets no wrapped key, since it would allow guessing the password offline", async (t) => {
  const { app, store, unlock, session } = await wrapping(t)
  await store({ password: anna.password, wrappedKey: WRAPPED })

  assert.equal((await unlock(loginKey("a wrong password"))).statusCode, 403)
  const noPassword = await app.inject({
    method: "POST",
    url: "/api/account/wrapped-key",
    cookies: { "__Host-session": session },
    payload: {}
  })
  assert.equal(noPassword.statusCode, 400)
  assert.equal(
    (await app.inject({ method: "POST", url: "/api/account/wrapped-key", payload: { password: anna.password } }))
      .statusCode,
    401
  )
})

test("a phone that wraps with a mistyped password learns it at once, and nothing is stored", async (t) => {
  const { store, unlock } = await wrapping(t)

  assert.equal((await store({ password: loginKey("correct horse batery"), wrappedKey: WRAPPED })).statusCode, 403)

  assert.equal((await unlock(anna.password)).statusCode, 404)
})

test("only the recording phone stores a wrapped key, so another paired device can't replace it", async (t) => {
  const { store, unlock, pairPhone } = await wrapping(t)
  const other = await pairPhone("Tablet")

  assert.equal((await store({ password: anna.password, wrappedKey: WRAPPED }, other)).statusCode, 403)

  assert.equal((await unlock(anna.password)).statusCode, 404)
})

test("a wrapped key that isn't 60 bytes is refused, so the browser never gets one it can't open", async (t) => {
  const { store } = await wrapping(t)

  for (const size of [59, 61]) {
    const wrappedKey = randomBytes(size).toString("base64")
    assert.equal((await store({ password: anna.password, wrappedKey })).statusCode, 400)
  }
})

test("a person only ever gets their own wrapped key", async (t) => {
  const { app, store, unlock, session } = await wrapping(t)
  await store({ password: anna.password, wrappedKey: WRAPPED })
  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
  const { token } = (
    await app.inject({ method: "POST", url: "/api/invites", cookies: { "__Host-session": session } })
  ).json()
  const accepted = await app.inject({ method: "POST", url: "/api/invites/accept", payload: { token, ...ben } })
  const benSession = accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value

  assert.equal((await unlock(ben.password, benSession)).statusCode, 404)
})

test("a password changed while the phone's password was checked leaves no wrapped key for the old one", async (t) => {
  const { store, superuser } = await wrapping(t)
  const blocker = await superuser.connect()
  let stored
  try {
    await blocker.query("begin")
    await blocker.query("lock table account_keys in exclusive mode")
    stored = store({ password: anna.password, wrappedKey: WRAPPED })
    await waitingFor(superuser, "%for update of a%")
    await blocker.query("update users set password_hash = 'changed' where email = $1", [anna.email])
    await blocker.query("commit")
  } finally {
    blocker.release()
  }

  assert.equal((await stored).statusCode, 409)
  const { rows } = await superuser.query("select wrapped_key from account_keys")
  assert.equal(rows[0].wrapped_key, null)
})

test("wrong passwords for storing or fetching the wrapped key count like wrong logins", async (t) => {
  const { store, unlock } = await wrapping(t)

  for (let i = 0; i < 10; i++) {
    assert.equal((await store({ password: loginKey(`guess ${i}`), wrappedKey: WRAPPED })).statusCode, 403)
  }
  assert.equal((await store({ password: anna.password, wrappedKey: WRAPPED })).statusCode, 429)
  assert.equal((await unlock(anna.password)).statusCode, 429)
})

test("storing a wrapped key counts against the device's upload limit before any work", async (t) => {
  const { store, unlock, pool, superuser } = await wrapping(t)
  const { rows } = await superuser.query("select id from devices where name = 'Pixel 7'")
  await assert.rejects(async () => {
    for (;;) await countUpload(pool, rows[0].id)
  })

  assert.equal((await store({ password: anna.password, wrappedKey: WRAPPED })).statusCode, 429)
  assert.equal((await unlock(anna.password)).statusCode, 404)
})

test("a new phone gets the wrapped seed with the password, so a switch needs no recovery words", async (t) => {
  const { app, store, pairPhone } = await wrapping(t)
  const newPhone = await pairPhone("New phone")
  const fetch = (password: string) =>
    app.inject({
      method: "POST",
      url: "/v1/account/wrapped-key",
      headers: { authorization: `Bearer ${newPhone}` },
      payload: { password }
    })
  assert.equal((await fetch(anna.password)).statusCode, 404)

  await store({ password: anna.password, wrappedKey: WRAPPED })

  assert.equal((await fetch(loginKey("a wrong password"))).statusCode, 403)
  const fetched = await fetch(anna.password)
  assert.equal(fetched.statusCode, 200)
  assert.deepEqual(fetched.json(), { wrappedKey: WRAPPED })
})

test("a phone's token alone or guessed passwords don't get the wrapped seed, since it allows guessing offline", async (t) => {
  const { app, store, pairPhone } = await wrapping(t)
  await store({ password: anna.password, wrappedKey: WRAPPED })
  const newPhone = await pairPhone("New phone")
  const fetch = (payload: object) =>
    app.inject({
      method: "POST",
      url: "/v1/account/wrapped-key",
      headers: { authorization: `Bearer ${newPhone}` },
      payload
    })

  assert.equal((await fetch({})).statusCode, 400)
  for (let i = 0; i < 10; i++) assert.equal((await fetch({ password: loginKey(`guess ${i}`) })).statusCode, 403)
  assert.equal((await fetch({ password: anna.password })).statusCode, 429)
})
