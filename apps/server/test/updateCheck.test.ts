import assert from "node:assert/strict"
import { createServer, type IncomingHttpHeaders } from "node:http"
import type { AddressInfo } from "node:net"
import { type TestContext, test } from "node:test"
import { buildApp } from "../src/app.ts"
import { isNewer } from "../src/updates/newestRelease.ts"
import { UpdateCheck } from "../src/updates/updateCheck.ts"
import { VERSION } from "../src/version.ts"
import { loginKey } from "./loginKey.ts"
import { start } from "./phone.ts"

const NEWER = { version: "99.0.0", date: "2027-02-01", text: "The day view loads faster." }

/** A server that reads the newest version from this machine, which `site.answer` or `site.status` changes. */
async function checking(t: TestContext) {
  const site = {
    answer: JSON.stringify(NEWER),
    status: 200,
    asked: [] as { url: string; headers: IncomingHttpHeaders }[]
  }
  const web = createServer(({ url, headers }, response) => {
    site.asked.push({ url: url!, headers })
    response.writeHead(site.status, { location: "/elsewhere" }).end(site.answer)
  })
  await new Promise<void>((done) => web.listen(0, "127.0.0.1", done))
  t.after(() => web.close())
  t.mock.method(console, "error", () => {})

  const server = await start(t)
  const updates = new UpdateCheck(server.pool, `http://127.0.0.1:${(web.address() as AddressInfo).port}/index.json`)
  const app = buildApp(server.pool, {}, undefined, undefined, undefined, updates)
  t.after(() => app.close())
  const as = (method: "GET" | "PUT", payload?: object, session = server.session) =>
    app.inject({ method, url: "/api/updates", payload, cookies: { "__Host-session": session } })
  const read = async () => (await as("GET")).json()
  return { app, server, site, updates, as, read }
}

test("a check tells admins about a newer version and says nothing about this server", async (t) => {
  const { site, updates, read } = await checking(t)
  assert.deepEqual(await read(), { on: true, checkedAt: null, newest: null })

  await updates.run()

  const { on, checkedAt, newest } = await read()
  assert.deepEqual([on, newest], [true, NEWER])
  assert.ok(Date.now() - Date.parse(checkedAt) < 60_000)
  assert.equal(site.asked.length, 1)
  const [{ url, headers }] = site.asked
  assert.equal(url, "/index.json")
  assert.equal(headers["user-agent"], "node")
  assert.ok(!JSON.stringify(headers).includes(VERSION))
})

test("the version that runs, an older one and a file without one count as checked, with nothing newer", async (t) => {
  const { site, updates, read } = await checking(t)
  for (const answer of [{ ...NEWER, version: VERSION }, { ...NEWER, version: "0.0.9" }, {}]) {
    site.answer = JSON.stringify(answer)
    await updates.run()
    const { checkedAt, newest } = await read()
    assert.ok(checkedAt)
    assert.equal(newest, null)
  }
})

test("a failed check keeps the last one that worked", async (t) => {
  const { site, updates, read } = await checking(t)
  await updates.run()
  const before = await read()

  const failing: [number, string][] = [
    [500, ""],
    [302, ""],
    [200, "<html>"],
    [200, "null"],
    [200, JSON.stringify({ ...NEWER, version: "v100.0.0" })],
    [200, JSON.stringify({ ...NEWER, version: "100.0.0", date: "2027-02-99" })],
    [200, JSON.stringify({ version: "100.0.0", date: "2027-02-01" })],
    [200, JSON.stringify({ ...NEWER, version: "100.0.0", text: "a".repeat(100_000) })]
  ]
  for (const [status, answer] of failing) {
    Object.assign(site, { status, answer })
    await updates.run()
    assert.deepEqual(await read(), before, `${status} ${answer.slice(0, 60)}`)
  }
  // The redirect wasn't followed.
  assert.ok(site.asked.every(({ url }) => url === "/index.json"))
})

test("switched off the server asks for nothing and names no version, and switched on it asks at once", async (t) => {
  const { site, updates, as, read } = await checking(t)
  await updates.run()

  assert.equal((await as("PUT", { on: false })).statusCode, 204)
  await updates.run()
  assert.equal(site.asked.length, 1)
  assert.deepEqual(await read(), { on: false, checkedAt: null, newest: null })

  assert.equal((await as("PUT", { on: true })).statusCode, 204)
  assert.equal(site.asked.length, 2)
  assert.deepEqual((await read()).newest, NEWER)
})

test("a server that isn't set up yet checks too", async (t) => {
  const { server, site, updates } = await checking(t)
  await server.superuser.query("delete from setup")
  await updates.run()
  assert.equal(site.asked.length, 1)
})

test("only admins read and switch the check", async (t) => {
  const { app, server, as, read } = await checking(t)
  const invite = await app.inject({
    method: "POST",
    url: "/api/invites",
    cookies: { "__Host-session": server.session }
  })
  const accepted = await app.inject({
    method: "POST",
    url: "/api/invites/accept",
    payload: {
      token: invite.json().token,
      name: "Ben",
      email: "ben@example.com",
      password: loginKey("another long password")
    }
  })
  const ben = accepted.cookies.find((cookie) => cookie.name === "__Host-session")!.value

  assert.equal((await as("GET", undefined, ben)).statusCode, 403)
  assert.equal((await as("PUT", { on: false }, ben)).statusCode, 403)
  assert.equal((await read()).on, true)
})

test("versions compare by their numbers, so 0.10.0 is newer than 0.9.0", () => {
  assert.ok(isNewer("0.10.0", "0.9.0"))
  assert.ok(isNewer("1.0.0", "0.99.99"))
  assert.ok(!isNewer("0.9.0", "0.10.0"))
  assert.ok(!isNewer("0.2.0", "0.2.0"))
})
