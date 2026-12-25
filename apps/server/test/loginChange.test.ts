import assert from "node:assert/strict"
import { hkdfSync, randomBytes } from "node:crypto"
import { test, type TestContext } from "node:test"
import { hashPassword } from "../src/accounts/passwords.ts"
import { fromBase64, toBase64 } from "../web/src/history/bytes.ts"
import { wrapSeed } from "../web/src/history/keys.ts"
import { unlockWith } from "../web/src/history/unlock.ts"
import { loginChangeMessage, loginChangeProblem } from "../web/src/components/features/account/loginChangeText.ts"
import { resetCommand } from "../web/src/components/features/account/resetCommand.ts"
import { changeLoginKeys } from "../web/src/password/changeLogin.ts"
import { loginKey } from "./loginKey.ts"
import { anna, start } from "./phone.ts"

/** Stands in for Argon2id, salted by the email as the real keys are. */
const derive = async (email: string, password: string) => ({
  loginKey: loginKey(`login ${email.toLowerCase()} ${password}`),
  unlockKey: loginKey(`unlock ${email.toLowerCase()} ${password}`)
})

const OLD = "correct horse battery"
const NEW = "a much longer password"
const seed = randomBytes(32)
const account = randomBytes(16)
const keyCheck = Buffer.from(hkdfSync("sha256", seed, Buffer.alloc(0), "colota/key-check/v2", 32))

/** Anna's phone wrapped the seed with her password; the page's requests go to the server under her session. */
async function changing(t: TestContext, wrapped: "seed" | "none" | "other" = "seed") {
  const phone = {
    account: account.toString("base64"),
    device: randomBytes(16).toString("base64"),
    keyCheck: keyCheck.toString("base64")
  }
  const server = await start(t, undefined, phone)
  const old = await derive(anna.email, OLD)
  await server.superuser.query("update users set password_hash = $1", [await hashPassword(old.loginKey)])
  if (wrapped !== "none") {
    const wrappedKey = await wrapSeed(fromBase64(old.unlockKey), wrapped === "seed" ? seed : randomBytes(32), account)
    const stored = await server.app.inject({
      method: "PUT",
      url: "/v1/account/wrapped-key",
      headers: { authorization: `Bearer ${server.token}` },
      payload: { password: old.loginKey, wrappedKey: toBase64(wrappedKey) }
    })
    assert.equal(stored.statusCode, 204)
  }
  let session = server.session
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    const res = await server.app.inject({
      method: (init?.method ?? "GET") as "GET",
      url,
      payload: init?.body as string | undefined,
      headers: init?.headers as Record<string, string> | undefined,
      cookies: { "__Host-session": session }
    })
    session = res.cookies.find((cookie) => cookie.name === "__Host-session")?.value ?? session
    const type = res.headers["content-type"]
    return new Response(res.statusCode === 204 ? null : res.body, {
      status: res.statusCode,
      headers: type ? { "content-type": String(type) } : {}
    })
  })
  const stored = async () =>
    (await server.superuser.query("select wrapped_key from account_keys")).rows[0].wrapped_key as Buffer | null
  return { ...server, stored }
}

test("a new email and password keep the history readable: the seed wrapped again opens with the new keys only", async (t) => {
  const { stored } = await changing(t)
  const to = { email: "anna@mail.example.org", password: NEW }

  assert.deepEqual(await changeLoginKeys({ email: anna.email, password: OLD }, to, derive), { kind: "ok" })

  const opened = await unlockWith(await derive(to.email, NEW))
  assert.equal(opened.kind, "ok")
  assert.deepEqual(opened.kind === "ok" && Buffer.from(opened.recoveryKey), seed)
  assert.equal((await unlockWith(await derive(anna.email, OLD))).kind, "wrong")
  assert.equal((await unlockWith(await derive(anna.email, NEW))).kind, "wrong", "the email salts the keys")
  assert.equal((await stored())!.length, 60)
})

test("a wrong password stops before any new key is derived and changes nothing", async (t) => {
  const { stored } = await changing(t)
  const before = await stored()
  const derived: string[] = []
  const counting = (email: string, password: string) => {
    derived.push(password)
    return derive(email, password)
  }

  const result = await changeLoginKeys(
    { email: anna.email, password: "a wrong guess" },
    { email: anna.email, password: NEW },
    counting
  )

  assert.deepEqual(result, { kind: "wrong" })
  assert.deepEqual(derived, ["a wrong guess"])
  assert.deepEqual(await stored(), before)
  assert.equal((await unlockWith(await derive(anna.email, OLD))).kind, "ok")
})

test("without a wrapped seed the password changes and the phone is left to wrap the seed again", async (t) => {
  const { app, token, stored } = await changing(t, "none")

  assert.deepEqual(
    await changeLoginKeys({ email: anna.email, password: OLD }, { email: anna.email, password: NEW }, derive),
    { kind: "ok" }
  )

  assert.equal(await stored(), null)
  const read = await app.inject({ url: "/v1/account", headers: { authorization: `Bearer ${token}` } })
  assert.equal(read.json().wrappedKey, false)
})

test("a wrapped seed that isn't the account's is never wrapped again, and the password stays", async (t) => {
  const { stored } = await changing(t, "other")
  const before = await stored()

  assert.deepEqual(
    await changeLoginKeys({ email: anna.email, password: OLD }, { email: anna.email, password: NEW }, derive),
    { kind: "stale" }
  )

  assert.deepEqual(await stored(), before)
  assert.equal((await unlockWith(await derive(anna.email, NEW))).kind, "wrong")
})

test("the form names what to fix before any key is derived, and each refusal in words", () => {
  const entered = (newPassword: string, newEmail = "") => ({ newEmail, newPassword })

  assert.equal(
    loginChangeProblem("password", anna.email, entered("short")),
    "Use at least 12 characters for the password."
  )
  assert.equal(loginChangeProblem("password", anna.email, entered(NEW)), null)
  assert.equal(
    loginChangeProblem("email", anna.email, entered("", " ANNA@example.com ")),
    "This is your email already."
  )
  assert.equal(loginChangeProblem("email", anna.email, entered("", "anna@mail.example.org")), null)

  assert.equal(loginChangeMessage({ kind: "wrong" }, "email"), "Wrong password.")
  assert.equal(loginChangeMessage({ kind: "emailTaken" }, "email"), "Another account on this server uses this email.")
  assert.equal(loginChangeMessage({ kind: "failed" }, "password"), "Changing the password didn't work. Try again.")
  assert.match(loginChangeMessage({ kind: "unanswered" }, "password"), /old password no longer works, use the new one/)
  assert.match(loginChangeMessage({ kind: "unanswered" }, "email"), /old email no longer works, use the new one/)
  assert.match(loginChangeMessage({ kind: "stale" }, "password"), /doesn't open your history/)
})

test("the reset command names the typed email, quoted where a shell would split or run it", () => {
  const command = "docker compose run --rm colota admin.cjs reset-password"
  assert.equal(resetCommand(" anna@example.com "), `${command} anna@example.com`)
  assert.equal(resetCommand(""), `${command} you@example.com`)
  assert.equal(resetCommand("o'neil@example.com"), `${command} 'o'\\''neil@example.com'`)
  assert.equal(resetCommand("a@b.c; rm -rf ~"), `${command} 'a@b.c; rm -rf ~'`)
})
