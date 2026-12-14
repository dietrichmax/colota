import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import { test, type TestContext } from "node:test"
import { browserCookie } from "../src/http/cookies.ts"
import { countSessionRead } from "../src/http/limits.ts"
import type { Mail } from "../src/mail/mail.ts"
import { tokenFrom } from "../web/src/utils/tokenLink.ts"
import { loginKey } from "./loginKey.ts"
import { anna, makeBlock, start, waitingFor } from "./phone.ts"

const URL = "https://colota.example.com"
const WRAPPED = randomBytes(60).toString("base64")
const REWRAPPED = randomBytes(60).toString("base64")
const newPassword = loginKey("a brand new password")

type Response = { cookies: { name: string; value: string }[] }
const sessionOf = (res: Response) => res.cookies.find((cookie) => cookie.name === "__Host-session")?.value
// Mail goes out after the answer.
const settled = () => new Promise((resolve) => setImmediate(resolve))

/** Anna's recording phone stored her wrapped seed, and the server mails. */
async function changing(t: TestContext, settings: { COLOTA_URL?: string } = { COLOTA_URL: URL }, mails = true) {
  const sent: Mail[] = []
  const mailer = { send: async (mail: Mail) => void sent.push(mail), verify: async () => {} }
  const server = await start(t, settings, undefined, mails ? mailer : undefined)
  const { app, session, token } = server
  const asAnna = (method: "GET" | "POST" | "PATCH", url: string, payload?: object, as = session) =>
    app.inject({ method, url, payload, cookies: { "__Host-session": as } })
  const storeWrapped = (password = anna.password) =>
    app.inject({
      method: "PUT",
      url: "/v1/account/wrapped-key",
      headers: { authorization: `Bearer ${token}` },
      payload: { password, wrappedKey: WRAPPED }
    })
  assert.equal((await storeWrapped()).statusCode, 204)
  const change = (body: Partial<{ password: string; email: string; newPassword: string; wrappedKey: string | null }>) =>
    asAnna("POST", "/api/me/login", {
      password: anna.password,
      email: anna.email,
      newPassword,
      wrappedKey: REWRAPPED,
      ...body
    })
  const login = (email: string, password: string, remoteAddress?: string) =>
    app.inject({ method: "POST", url: "/api/login", payload: { email, password }, remoteAddress })
  const stored = async () =>
    (await server.superuser.query("select wrapped_key from account_keys")).rows[0].wrapped_key?.toString("base64") ??
    null
  // A reset link is made after the answer, so its mail comes later still.
  const mailed = async (count: number) => {
    for (let i = 0; sent.length < count && i < 500; i++) await new Promise((resolve) => setTimeout(resolve, 10))
    await settled()
    return sent
  }
  // Leaves out the mail of the phone pairing above.
  await settled()
  sent.length = 0
  return { ...server, sent, mailed, asAnna, storeWrapped, change, login, stored }
}

test("a new name shows wherever the account is named, and the change counts as a session read", async (t) => {
  const { asAnna, pool, superuser } = await changing(t)

  assert.equal((await asAnna("PATCH", "/api/me", { name: "Anna Berg" })).statusCode, 204)
  assert.equal((await asAnna("GET", "/api/me")).json().name, "Anna Berg")
  assert.deepEqual(
    (await asAnna("GET", "/api/users")).json().map((user: { name: string }) => user.name),
    ["Anna Berg"]
  )
  assert.equal((await asAnna("PATCH", "/api/me", { name: "" })).statusCode, 400)

  const { rows } = await superuser.query("select id from users")
  await assert.rejects(async () => {
    for (;;) await countSessionRead(pool, rows[0].id)
  })
  assert.equal((await asAnna("PATCH", "/api/me", { name: "Anna" })).statusCode, 429)
})

test("a new password keeps the history readable, ends every other login and signs this browser in again", async (t) => {
  const { app, session, sent, mailed, asAnna, change, login, stored, results, phone, superuser } = await changing(t)
  const other = sessionOf(await login(anna.email, anna.password))!
  assert.equal((await asAnna("POST", "/api/pairings", { password: anna.password })).statusCode, 201)
  await app.inject({ method: "POST", url: "/api/password-reset/request", payload: { email: anna.email } })
  const { token: resetToken } = tokenFrom(
    new globalThis.URL((await mailed(1))[0].text.match(/https:\S+#reset=\S+/)![0]).hash
  )!
  sent.length = 0

  const res = await change({})

  assert.equal(res.statusCode, 204)
  assert.equal(await stored(), REWRAPPED, "the seed the browser wrapped with the new password")
  for (const old of [session, other]) assert.equal((await asAnna("GET", "/api/me", undefined, old)).statusCode, 401)
  assert.equal((await asAnna("GET", "/api/me", undefined, sessionOf(res))).statusCode, 200)
  assert.equal((await superuser.query("select 1 from pairings")).rowCount, 0)
  assert.equal((await superuser.query("select 1 from browsers")).rowCount, 1, "only this browser's new one")
  const reset = await app.inject({ method: "POST", url: "/api/password-reset/email", payload: { token: resetToken } })
  assert.equal(reset.statusCode, 404, "a link mailed before would undo the change")
  assert.equal((await login(anna.email, anna.password)).statusCode, 401)
  assert.equal((await login(anna.email, newPassword)).statusCode, 204)
  // The phone records on, and only an email change mails.
  assert.deepEqual(await results([makeBlock(phone)]), ["stored"])
  await settled()
  assert.equal(sent.length, 0)
  assert.equal(
    (await app.inject({ url: "/api/account", cookies: { "__Host-session": sessionOf(res)! } })).json().unlockable,
    true
  )
})

test("a new email signs in from then on, and the old address hears of it", async (t) => {
  const { sent, change, login } = await changing(t)

  const res = await change({ email: "Anna@Mail.example.org" })

  assert.equal(res.statusCode, 204)
  const browserCookies = res.cookies.filter((cookie) => cookie.name.startsWith("__Host-browser-"))
  assert.deepEqual(
    browserCookies.map((cookie) => cookie.name),
    [browserCookie("anna@mail.example.org")]
  )
  assert.equal((await login(anna.email, newPassword)).statusCode, 401)
  assert.equal((await login("anna@mail.example.org", newPassword)).statusCode, 204)
  await settled()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, anna.email)
  assert.match(sent[0].text, /signs in with anna@mail\.example\.org instead of this address since .* UTC/)
  assert.match(sent[0].text, new RegExp(`on ${URL} `))
})

test("without a wrapped seed from the browser the phone's old one goes, since it opens with the old password only", async (t) => {
  const { app, token, change, stored, storeWrapped } = await changing(t)

  assert.equal((await change({ wrappedKey: null })).statusCode, 204)

  assert.equal(await stored(), null)
  const account = await app.inject({ url: "/v1/account", headers: { authorization: `Bearer ${token}` } })
  assert.equal(account.json().wrappedKey, false, "the phone asks for the new password")
  assert.equal((await storeWrapped()).statusCode, 403)
  assert.equal((await storeWrapped(newPassword)).statusCode, 204)
})

test("a wrong password or a taken email changes nothing, and wrong passwords count like logins", async (t) => {
  const { app, session, change, login, stored } = await changing(t)
  const invite = await app.inject({ method: "POST", url: "/api/invites", cookies: { "__Host-session": session } })
  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
  await app.inject({ method: "POST", url: "/api/invites/accept", payload: { token: invite.json().token, ...ben } })

  const taken = await change({ email: "BEN@example.com" })
  assert.equal(taken.statusCode, 409)
  assert.equal(taken.json().detail, "Another account on this server uses this email")
  assert.equal((await change({ wrappedKey: "AAAA" })).statusCode, 400)
  for (let i = 0; i < 10; i++) assert.equal((await change({ password: loginKey(`guess ${i}`) })).statusCode, 403)
  assert.equal((await change({})).statusCode, 429)

  assert.equal(await stored(), WRAPPED)
  // From another network, since this one used up Anna's attempts.
  assert.equal((await login(anna.email, anna.password, "192.0.2.9")).statusCode, 204)
  assert.equal((await login(ben.email, ben.password, "192.0.2.9")).statusCode, 204)
})

test("a wrapped key store that waits for a login change is refused, since the password it was checked with is gone", async (t) => {
  const { change, storeWrapped, stored, superuser } = await changing(t)
  const blocker = await superuser.connect()
  let changed, storing
  try {
    await blocker.query("begin")
    await blocker.query("select 1 from account_keys for update")
    changed = change({})
    await waitingFor(superuser, "%account_keys set wrapped_key = $2%")
    storing = storeWrapped()
    await waitingFor(superuser, "%for update of a%")
    await blocker.query("commit")
  } finally {
    blocker.release()
  }

  assert.equal((await changed).statusCode, 204)
  assert.equal((await storing).statusCode, 409)
  assert.equal(await stored(), REWRAPPED)
})

test("a login change that waits for a wrapped key store replaces what it stored, since it holds the same password", async (t) => {
  const { change, storeWrapped, stored, superuser } = await changing(t)
  const blocker = await superuser.connect()
  let changed, storing
  try {
    await blocker.query("begin")
    await blocker.query("select 1 from account_keys for update")
    storing = storeWrapped()
    await waitingFor(superuser, "%for update of a%")
    changed = change({})
    await waitingFor(superuser, "%account_keys set wrapped_key = $2%")
    await blocker.query("commit")
  } finally {
    blocker.release()
  }

  assert.equal((await storing).statusCode, 204)
  assert.equal((await changed).statusCode, 204)
  assert.equal(await stored(), REWRAPPED)
})

test("Forgot password mails a link that resets, and answers alike for an email no account uses", async (t) => {
  const { app, sent, mailed } = await changing(t)
  const ask = (email: string) => app.inject({ method: "POST", url: "/api/password-reset/request", payload: { email } })

  assert.equal((await ask("nobody@example.com")).statusCode, 204)
  assert.equal((await ask("ANNA@example.com")).statusCode, 204)
  await mailed(1)

  assert.equal(sent.length, 1)
  assert.equal(sent[0].to, anna.email)
  const link = sent[0].text.match(/https:\S+#reset=\S+/)![0]
  assert.ok(link.startsWith(`${URL}/#reset=`))
  const { token } = tokenFrom(new globalThis.URL(link).hash)!
  const res = await app.inject({ method: "POST", url: "/api/password-reset/email", payload: { token } })
  assert.deepEqual(res.json(), { email: anna.email })
})

test("the sign-in page offers a mailed link only with SMTP and COLOTA_URL, which the link is made from", async (t) => {
  const status = async (settings: { COLOTA_URL?: string }, mails = true) => {
    const { app } = await changing(t, settings, mails)
    const ask = await app.inject({
      method: "POST",
      url: "/api/password-reset/request",
      payload: { email: anna.email }
    })
    return [(await app.inject({ url: "/api/setup" })).json().resetByMail, ask.statusCode]
  }

  assert.deepEqual(await status({ COLOTA_URL: URL }), [true, 204])
  assert.deepEqual(await status({}), [false, 404])
  assert.deepEqual(await status({ COLOTA_URL: URL }, false), [false, 404])
})

test("asking for a link counts for the network, and each email gets 3 mails in 15 minutes, used or not", async (t) => {
  const { app, mailed } = await changing(t)
  const ask = (email: string, remoteAddress = "192.0.2.1") =>
    app.inject({ method: "POST", url: "/api/password-reset/request", payload: { email }, remoteAddress })

  for (const email of [anna.email, "nobody@example.com"]) {
    for (let i = 0; i < 3; i++) assert.equal((await ask(email)).statusCode, 204)
    assert.equal((await ask(email.toUpperCase(), "192.0.2.2")).statusCode, 429)
  }
  for (let i = 0; i < 24; i++) await ask(`someone${i}@example.com`)
  assert.equal((await ask("someone@example.com")).statusCode, 429)
  assert.equal((await ask("someone@example.com", "192.0.2.3")).statusCode, 204)
  assert.equal((await mailed(3)).length, 3)
})
