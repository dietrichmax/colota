import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"
import { PHONE_BODY_BYTES } from "../src/routes/phone.ts"
import { countSessionRead } from "../src/http/limits.ts"
import { loginKey } from "./loginKey.ts"
import type { Mailer } from "../src/mail/mail.ts"
import { start } from "./phone.ts"

async function checking(t: TestContext, settings?: Parameters<typeof start>[1], mailer?: Mailer) {
  const server = await start(t, settings, undefined, mailer)
  const read = (
    headers: Record<string, string> = {},
    remoteAddress?: string,
    session: string | null = server.session
  ) =>
    server.app.inject({
      url: "/api/checks",
      headers,
      remoteAddress,
      cookies: session ? { "__Host-session": session } : undefined
    })
  const upload = (bytes = PHONE_BODY_BYTES, session: string | null = server.session) =>
    server.app.inject({
      method: "POST",
      url: "/api/checks/upload",
      headers: { "content-type": "application/octet-stream" },
      payload: Buffer.alloc(bytes),
      cookies: session ? { "__Host-session": session } : undefined
    })
  const mail = (session: string | null = server.session) =>
    server.app.inject({ url: "/api/checks/mail", cookies: session ? { "__Host-session": session } : undefined })
  return { ...server, read, upload, mail }
}

test("the setup check learns how requests reach the server, its database and its clock", async (t) => {
  const { read } = await checking(t)
  const before = Date.now()

  const res = await read()

  assert.equal(res.statusCode, 200)
  const checks = res.json()
  assert.equal(checks.proxy, "none")
  assert.ok(Number.parseInt(checks.database) >= 16, checks.database)
  assert.equal(checks.times.length, 2, "Node's clock and the database's, since deletions use the database's")
  for (const time of checks.times) assert.ok(Math.abs(time - before) < 60_000, String(time))
})

test("the setup check tells whether the server can write its backups, so a missing mount shows before the first one", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "colota-checks-"))
  t.after(() => rm(dir, { recursive: true, force: true }))

  const mounted = await checking(t, { COLOTA_BACKUP_DIR: dir })
  assert.deepEqual((await mounted.read()).json().backups, { dir, writable: true })
  const missing = await checking(t, { COLOTA_BACKUP_DIR: join(dir, "missing") })
  assert.deepEqual((await missing.read()).json().backups, { dir: join(dir, "missing"), writable: false })
})

test("a proxy that TRUST_PROXY doesn't name is reported with its address, so the admin can add it", async (t) => {
  t.mock.method(console, "warn", () => {})
  const { read } = await checking(t, { TRUST_PROXY: "10.0.0.1" })
  const forwarded = { "x-forwarded-for": "203.0.113.9" }

  const trusted = (await read(forwarded, "10.0.0.1")).json()
  const untrusted = (await read(forwarded, "192.0.2.1")).json()

  assert.deepEqual([trusted.proxy, trusted.proxyAddress], ["trusted", undefined])
  assert.deepEqual([untrusted.proxy, untrusted.proxyAddress], ["untrusted", "192.0.2.1"])
})

test("without TRUST_PROXY any reverse proxy is untrusted, the most common mistake", async (t) => {
  t.mock.method(console, "warn", () => {})
  const { read } = await checking(t)

  const checks = (await read({ "x-forwarded-for": "203.0.113.9" }, "172.18.0.5")).json()

  assert.deepEqual([checks.proxy, checks.proxyAddress], ["untrusted", "172.18.0.5"])
})

test("an outer proxy that TRUST_PROXY doesn't name is found, though the one in front of the server is trusted", async (t) => {
  t.mock.method(console, "warn", () => {})
  const { read } = await checking(t, { TRUST_PROXY: "10.0.0.1" })

  const checks = (await read({ "x-forwarded-for": "203.0.113.9, 198.51.100.7" }, "10.0.0.1")).json()

  assert.deepEqual([checks.proxy, checks.proxyAddress], ["untrusted", "198.51.100.7"])
})

test("the upload check takes as much as a phone sends at once, so a proxy limit below that shows up", async (t) => {
  const { upload } = await checking(t)

  assert.equal((await upload()).statusCode, 204)
  assert.equal((await upload(PHONE_BODY_BYTES + 1)).statusCode, 413)
})

test("only an admin runs the setup check, since it tells how the server is set up", async (t) => {
  const { app, read, upload, mail, session } = await checking(t)
  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("another long password") }
  const { token } = (
    await app.inject({ method: "POST", url: "/api/invites", cookies: { "__Host-session": session } })
  ).json()
  const accepted = await app.inject({ method: "POST", url: "/api/invites/accept", payload: { token, ...ben } })
  const bensSession = accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value

  assert.equal((await read({}, undefined, bensSession)).statusCode, 403)
  assert.equal((await upload(PHONE_BODY_BYTES, bensSession)).statusCode, 403)
  assert.equal((await mail(bensSession)).statusCode, 403)
  assert.equal((await read({}, undefined, null)).statusCode, 401)
  assert.equal((await upload(PHONE_BODY_BYTES, null)).statusCode, 401)
})

test("upload checks have their own small limit, counted before the body, since each sends 4 MB", async (t) => {
  const { upload } = await checking(t)
  for (let i = 0; i < 10; i++) assert.equal((await upload(1)).statusCode, 204)

  assert.equal((await upload(1)).statusCode, 429)
  assert.equal((await upload(PHONE_BODY_BYTES + 1)).statusCode, 429)
})

test("reading the checks counts as a session read", async (t) => {
  const { read, mail, pool, superuser } = await checking(t)
  const { rows } = await superuser.query("select id from users")
  await assert.rejects(async () => {
    for (;;) await countSessionRead(pool, rows[0].id)
  })

  assert.equal((await read()).statusCode, 429)
  assert.equal((await mail()).statusCode, 429)
})

test("the mail check tells off, a working login and a failure by its code alone, so no address shows", async (t) => {
  const mail = async (mailer?: Mailer) => (await (await checking(t, undefined, mailer)).mail()).json()
  const refused = Object.assign(new Error("535 anna@example.com: bad login"), { code: "EAUTH" })

  assert.deepEqual(await mail(), { mail: "off" })
  assert.deepEqual(await mail({ send: async () => {}, verify: async () => true }), { mail: "ok" })
  assert.deepEqual(await mail({ send: async () => {}, verify: () => Promise.reject(refused) }), {
    mail: "failed",
    mailError: "EAUTH"
  })
})
