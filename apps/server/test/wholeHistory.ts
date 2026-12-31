/**
 * A history from setup to a phone switch, an accepted invite, a password reset and a login change, with every column of
 * every table set.
 */
import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import type { TestContext } from "node:test"
import { mailSilentPhones } from "../src/devices/silentPhones.ts"
import { storeImmich } from "../src/immich/immichAddress.ts"
import type { Mail } from "../src/mail/mail.ts"
import { loginKey } from "./loginKey.ts"
import { anna, makeBlock, makeLiveBlock, nextPhone, start, TODAY } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const as = (token: string) => ({ authorization: `Bearer ${token}` })
const base64 = (bytes: Buffer) => bytes.toString("base64")

const post = (server: Server, url: string, payload: object, token = server.token) =>
  server.app.inject({ method: "POST", url, headers: as(token), payload })

export async function wholeHistory(t: TestContext) {
  const mails: Mail[] = []
  const server = await start(t, { COLOTA_URL: "https://colota.example.org" }, undefined, {
    send: async (mail) => void mails.push(mail),
    verify: async () => {}
  })
  const { phone } = server
  const asAnna = (url: string, payload?: object) =>
    server.app.inject({ method: "POST", url, payload, cookies: { "__Host-session": server.session } })
  const days = [TODAY - 2, TODAY - 1, TODAY]

  const blocks = days.map((day) => makeBlock(phone, { day }))
  assert.deepEqual(await server.results(blocks), ["stored", "stored", "stored"])
  const deleted = await post(server, "/v1/deletions", { from: days[0], to: days[0] })
  assert.equal(deleted.statusCode, 200)

  const wrapped = await server.app.inject({
    method: "PUT",
    url: "/v1/account/wrapped-key",
    headers: as(server.token),
    payload: { password: anna.password, wrappedKey: base64(randomBytes(60)) }
  })
  assert.equal(wrapped.statusCode, 204)
  const unlocked = await server.app.inject({
    method: "POST",
    url: "/api/account/wrapped-key",
    cookies: { "__Host-session": server.session },
    payload: { password: anna.password }
  })
  assert.equal(unlocked.statusCode, 200)
  const kept = await server.app.inject({
    method: "PUT",
    url: "/api/session/kept-key",
    cookies: { "__Host-session": server.session },
    payload: { keptKey: base64(randomBytes(60)) }
  })
  assert.equal(kept.statusCode, 204)
  assert.equal((await asAnna("/api/trash", { id: randomUUID(), sealed: base64(randomBytes(1052)) })).statusCode, 201)
  const places = await server.app.inject({
    method: "PUT",
    url: "/api/places",
    cookies: { "__Host-session": server.session },
    payload: { version: 0, places: base64(randomBytes(1052)) }
  })
  assert.equal(places.statusCode, 200)
  const tripEdits = await server.app.inject({
    method: "PUT",
    url: "/v1/trip-edits",
    headers: { authorization: `Bearer ${server.token}` },
    payload: { version: 0, edits: base64(randomBytes(1052)) }
  })
  assert.equal(tripEdits.statusCode, 200)
  // Before the list, since a change of address deletes it. Past the route, which would ask an Immich at the address.
  await storeImmich(server.pool, { address: "http://immich:2283", openAddress: "https://photos.example.org" })
  const photos = await server.app.inject({
    method: "PUT",
    url: "/api/photos",
    cookies: { "__Host-session": server.session },
    payload: { version: 0, photos: base64(randomBytes(1052)) }
  })
  assert.equal(photos.statusCode, 200)
  const choices = await server.app.inject({
    method: "PUT",
    url: "/api/photo-choices",
    cookies: { "__Host-session": server.session },
    payload: { version: 0, choices: base64(randomBytes(1052)) }
  })
  assert.equal(choices.statusCode, 200)
  const map = await server.app.inject({
    method: "PUT",
    url: "/api/map",
    cookies: { "__Host-session": server.session },
    payload: {
      style: "https://tiles.example.org/light.json",
      dark: "https://tiles.example.org/dark.json",
      attribution: "© Example Tiles",
      elevation: true
    }
  })
  assert.equal(map.statusCode, 204)
  const layer = await server.app.inject({
    method: "POST",
    url: "/api/map/layers",
    cookies: { "__Host-session": server.session },
    payload: {
      type: "raster",
      name: "Aerial",
      url: "https://aerial.example.org/{z}/{x}/{y}.png",
      attribution: "© Example Aerial",
      minZoom: 8,
      maxZoom: 20
    }
  })
  assert.equal(layer.statusCode, 204)

  const next = nextPhone(phone)
  const nextToken = await server.pairPhone("New phone")
  const switched = await post(server, "/v1/account/switch", { password: anna.password, device: next.device }, nextToken)
  assert.equal(switched.statusCode, 201)
  const fetched = await post(server, "/v1/account/wrapped-key", { password: anna.password }, nextToken)
  assert.equal(fetched.statusCode, 200)
  assert.deepEqual(await server.results([makeBlock(next, { day: TODAY, first: 2 })], nextToken), ["stored"])

  const ben = { name: "Ben", email: "ben@example.com", password: loginKey("staple battery horse correct") }
  // A User-Agent like no browser's, so a stored copy of it can't be mistaken for the label.
  const userAgent = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0 leak-check"
  const accepted = await server.app.inject({
    method: "POST",
    url: "/api/invites/accept",
    headers: { "user-agent": userAgent },
    payload: { token: (await asAnna("/api/invites")).json().token, ...ben }
  })
  assert.equal(accepted.statusCode, 204)
  const users = await server.app.inject({ url: "/api/users", cookies: { "__Host-session": server.session } })
  const bensId = users.json().find((user: { email: string }) => user.email === ben.email).id
  const usedReset = (await asAnna(`/api/users/${bensId}/password-reset`, { password: anna.password })).json()
  const bensNewPassword = loginKey("horse staple correct battery")
  const reset = await server.app.inject({
    method: "POST",
    url: "/api/password-reset",
    headers: { "user-agent": userAgent },
    payload: { token: usedReset.token, password: bensNewPassword }
  })
  assert.equal(reset.statusCode, 204)
  const bensChangedPassword = loginKey("battery correct staple horse")
  const changed = await server.app.inject({
    method: "POST",
    url: "/api/me/login",
    headers: { "user-agent": userAgent },
    cookies: { "__Host-session": reset.cookies.find((cookie) => cookie.name === "__Host-session")!.value },
    payload: {
      password: bensNewPassword,
      email: "ben@mail.example.org",
      newPassword: bensChangedPassword,
      wrappedKey: null
    }
  })
  assert.equal(changed.statusCode, 204)
  // Open links and codes, so their tables hold data too.
  const invite = (await asAnna("/api/invites")).json()
  const pairing = (await asAnna("/api/pairings", { password: anna.password })).json()
  const openReset = (await asAnna(`/api/users/${bensId}/password-reset`, { password: anna.password })).json()
  const asked = await server.app.inject({
    method: "POST",
    url: "/api/password-reset/request",
    payload: { email: anna.email }
  })
  assert.equal(asked.statusCode, 204)
  // The link is made and mailed after the answer.
  const mailedLink = async () => {
    for (let i = 0; i < 500; i++) {
      const link = mails.map((mail) => mail.text.match(/#reset=(\S+)/)?.[1]).find(Boolean)
      if (link) return link
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error("No reset link mailed")
  }
  const mailedReset = await mailedLink()
  const unlock = (await asAnna("/api/unlock-request", {})).json()
  const answered = await post(
    server,
    `/v1/unlock-requests/${unlock.id}`,
    { sealed: base64(randomBytes(60)) },
    nextToken
  )
  assert.equal(answered.statusCode, 204)
  const started = await asAnna("/api/imports", { password: anna.password })
  const imported = { ...phone, device: started.json().id }
  const importBlock = makeBlock(imported, { day: TODAY - 1, kind: "day" })
  const importToken = started.json().token
  const importBatch = await asAnna("/api/imports/batches", { token: importToken, blocks: [base64(importBlock)] })
  assert.equal(importBatch.json().blocks[0].result, "stored")
  const live = await post(server, "/v1/live-links", { hours: 1 }, nextToken)
  assert.equal(live.statusCode, 201)
  const liveBlocks = { blocks: [base64(makeLiveBlock(live.json().id))] }
  const fed = await post(server, `/v1/live-links/${live.json().id}/blocks`, liveBlocks, nextToken)
  assert.equal(fed.json().blocks[0].result, "stored")
  const status = await server.app.inject({
    method: "PUT",
    url: "/v1/device/status",
    headers: as(nextToken),
    payload: { status: base64(randomBytes(540)) }
  })
  assert.equal(status.statusCode, 204)
  // A phone silent for a day that asked for the mail, so the silence columns hold data too.
  const { rows: phones } = await server.superuser.query("select id from devices where name = 'New phone'")
  const silent = await server.app.inject({
    method: "PATCH",
    url: `/api/devices/${phones[0].id}`,
    cookies: { "__Host-session": server.session },
    payload: { mailWhenSilent: true }
  })
  assert.equal(silent.statusCode, 204)
  await server.superuser.query("update devices set last_used_at = now() - interval '25 hours' where id = $1", [
    phones[0].id
  ])
  await mailSilentPhones(server.pool, { send: async () => {}, verify: async () => {} }, undefined)

  const bensSession = reset.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  const bensBrowser = reset.cookies.find((cookie) => cookie.name.startsWith("__Host-browser-"))!.value
  const bensChangedSession = changed.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  return {
    server,
    phone,
    next,
    nextToken,
    ben,
    bensNewPassword,
    bensChangedPassword,
    bensSession,
    bensBrowser,
    bensChangedSession,
    userAgent,
    invite,
    pairing,
    usedReset,
    openReset,
    mailedReset,
    importToken
  }
}
