import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import type { Pool } from "pg"
import {
  type Day,
  encryptingPhone,
  nextEncryptingPhone,
  openDay,
  type Point,
  privateBytes,
  sealCopy,
  sealDay
} from "./client.ts"
import { inHousehold } from "../src/database.ts"
import { anna, deleteRequest, makeAdoption, readRequest, start, TODAY } from "./phone.ts"

type Server = Awaited<ReturnType<typeof start>>

const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
const base64 = (bytes: Buffer) => bytes.toString("base64")

const post = (server: Server, url: string, payload: object, token = server.token) =>
  server.app.inject({ method: "POST", url, headers: bearer(token), payload })

/** Every value of every table as bytes, by table, and the columns that hold no value in any row. */
async function everythingStored(superuser: Pool) {
  const { rows: tables } = await superuser.query<{ name: string }>(
    "select tablename as name from pg_tables where schemaname = 'public' order by 1"
  )
  const asBytes = (value: unknown) =>
    Buffer.isBuffer(value)
      ? value
      : Buffer.from(
          value instanceof Date
            ? value.toISOString()
            : typeof value === "object"
              ? JSON.stringify(value)
              : String(value)
        )
  const stored = new Map<string, Buffer>()
  const unset: string[] = []
  for (const { name } of tables) {
    const { rows, fields } = await superuser.query(`select * from "${name}"`)
    const empty = fields.filter((field) => rows.every((row) => row[field.name] === null))
    unset.push(...empty.map((field) => `${name}.${field.name}`))
    stored.set(name, Buffer.concat(rows.flatMap((row) => Object.values(row).map(asBytes))))
  }
  return { stored, unset }
}

/** A request's values as sent, plus every base64 value decoded, which shows the framed records inside. */
function asReceived(value: unknown): Buffer[] {
  if (typeof value === "string") {
    return /^[A-Za-z0-9+/]+={0,2}$/.test(value)
      ? [Buffer.from(value), Buffer.from(value, "base64")]
      : [Buffer.from(value)]
  }
  if (value && typeof value === "object") return Object.values(value).flatMap(asReceived)
  return value === undefined ? [] : [Buffer.from(String(value))]
}

/** The secret raw, as hex and as base64 at each byte offset, so it is found inside a longer encoded value too. */
const forms = (secret: Buffer) => [
  secret,
  Buffer.from(secret.toString("hex")),
  ...(["base64", "base64url"] as const).flatMap((encoding) =>
    [0, 1, 2].map((shift) =>
      Buffer.from(
        Buffer.concat([Buffer.alloc(shift), secret])
          .toString(encoding)
          .slice(Math.ceil((8 * shift) / 6), Math.floor((8 * (shift + secret.length)) / 6))
      )
    )
  )
]
/** A coordinate as text to 4 decimals (about 10 m, and a point can't occur in base64) and as a float64. */
function positionForms(name: string, value: number): [string, Buffer][] {
  const text = String(value)
  const float = (write: "writeDoubleLE" | "writeDoubleBE") => {
    const bytes = Buffer.alloc(8)
    bytes[write](value)
    return bytes
  }
  return [
    [`${name} ${value}`, Buffer.from(text.slice(0, text.indexOf(".") + 5))],
    [`${name} ${value} as a float`, float("writeDoubleLE")],
    [`${name} ${value} as a big-endian float`, float("writeDoubleBE")]
  ]
}
const edPrivate = (key: { export(options: { format: "jwk" }): { d?: string } }) =>
  Buffer.from(key.export({ format: "jwk" }).d!, "base64url")

test("the server stores no position, key, password or token, receives no position or key, and shows no row to another household", async (t) => {
  const phone = await encryptingPhone()
  const received: Buffer[] = []
  const cookies: string[] = []
  const server = await start(t, undefined, {
    phone,
    prepare: (app) => {
      // Before validation, which drops unknown fields.
      app.addHook("preValidation", async ({ body, url, headers }) => {
        received.push(...asReceived(body), Buffer.from(url), ...asReceived(headers))
      })
      app.addHook("onSend", async (_request, reply) => {
        for (const cookie of [reply.getHeader("set-cookie") ?? []].flat()) cookies.push(String(cookie).split(";")[0])
      })
    }
  })
  const asAnna = (url: string, payload?: object) =>
    server.app.inject({ method: "POST", url, payload, cookies: { "__Host-session": server.session } })
  const days = [TODAY - 2, TODAY - 1, TODAY]
  // Half seconds, which no `sealed` or `until` in the requests can match.
  const points: Point[][] = days.map((day, i) => [
    { time: day * 86_400 + 28_800.5, lat: 47.8094127 + i * 0.0011113, lon: 13.0439871 + i * 0.0021117 },
    { time: day * 86_400 + 64_800.5, lat: 47.7981349 - i * 0.0013331, lon: 13.0477253 - i * 0.0017771 }
  ])

  const sealed = await Promise.all(days.map((day, i) => sealDay(phone, day, points[i])))
  await server.send({ keyCopies: sealed.flatMap((day) => day.keyCopies) })
  assert.deepEqual(await server.results(sealed.map((day) => day.block)), ["stored", "stored", "stored"])
  const deleted = await post(server, "/v1/deletions", { request: deleteRequest(phone, days[0], days[0]) })
  assert.equal(deleted.statusCode, 200)

  // Both readers open what came back, so the search below runs over real ciphertext.
  const readDays = async (token: string) =>
    (
      await server.app.inject({ url: `/v1/days?from=${days[1]}&to=${TODAY}&blocks=true`, headers: bearer(token) })
    ).json().days as Day[]
  for (const [i, day] of (await readDays(server.token)).entries()) {
    assert.deepEqual((await openDay(phone, day, phone.kem)).points, points[i + 1])
  }
  const next = await nextEncryptingPhone(phone)
  const nextToken = await server.pairPhone("New phone")
  const { id } = (await server.app.inject({ url: "/v1/device", headers: bearer(nextToken) })).json()
  assert.equal((await post(server, "/v1/account/read", { request: readRequest(phone, id) }, nextToken)).statusCode, 204)
  const adoptions: Buffer[] = []
  const ownCopies: Buffer[] = []
  for (const [i, day] of (await readDays(nextToken)).entries()) {
    const opened = await openDay(phone, day, phone.recovery)
    assert.deepEqual(opened.points, points[i + 1])
    adoptions.push(makeAdoption(next, day.day, day.inventory.map((entry) => entry.hash).sort()))
    for (const [key, dayKey] of opened.dayKeys)
      ownCopies.push(await sealCopy(next, next.card.kem, day.day, key, dayKey))
  }
  const card = base64(next.cardBytes)
  const switched = await post(server, "/v1/account/switch", { card, adoptions: adoptions.map(base64) }, nextToken)
  assert.equal(switched.statusCode, 201)
  const own = await server.send({ keyCopies: ownCopies }, nextToken)
  assert.deepEqual(
    own.keyCopies.map((copy) => copy.result),
    ["stored", "stored"]
  )

  // Open links and codes, so their tables hold data too.
  const invite = (await asAnna("/api/invites")).json()
  const pairing = (await asAnna("/api/pairings", { password: anna.password })).json()

  const { stored, unset } = await everythingStored(server.superuser)
  assert.deepEqual(unset, [], "every column holds a value, so the search covers all of them")
  // What is meant to be there is found, so the search can find a leak.
  const account = Buffer.from(phone.card.account)
  assert.ok(stored.get("cards")!.includes(account))
  assert.ok(received.some((bytes) => bytes.includes(account)))

  const neverSent = new Map<string, Buffer>([
    ...points
      .flat()
      .flatMap(({ time, lat, lon }): [string, Buffer][] => [
        [`time ${time}`, Buffer.from(String(time))],
        [`time ${time} as a date`, Buffer.from(new Date(time * 1000).toISOString())],
        ...positionForms("latitude", lat),
        ...positionForms("longitude", lon)
      ]),
    ...sealed.map(({ dayKey }, i): [string, Buffer] => [`day key ${i}`, dayKey]),
    ["root key", edPrivate(phone.rootKey)],
    ["signing key", edPrivate(phone.signKey)],
    ["new signing key", edPrivate(next.signKey)],
    ["phone key", await privateBytes(phone.kem)],
    ["new phone key", await privateBytes(next.kem)],
    ["recovery key", await privateBytes(phone.recovery)]
  ])
  const neverStored = new Map<string, Buffer>([
    ...neverSent,
    ["password", Buffer.from(anna.password)],
    ["device token", Buffer.from(server.token)],
    ["new device token", Buffer.from(nextToken)],
    ["invite token", Buffer.from(invite.token)],
    ["pairing code", Buffer.from(pairing.code)],
    ...cookies
      .filter((cookie) => cookie.split("=")[1])
      .map((cookie): [string, Buffer] => [`cookie ${cookie.split("=")[0]}`, Buffer.from(cookie.split("=")[1])])
  ])
  for (const [name, secret] of neverStored) {
    for (const form of forms(secret)) {
      for (const [table, bytes] of stored) assert.ok(!bytes.includes(form), `${table} holds the ${name}`)
    }
  }
  for (const [name, secret] of neverSent) {
    for (const form of forms(secret))
      assert.ok(!received.some((bytes) => bytes.includes(form)), `a request held the ${name}`)
  }

  const { rows: scoped } = await server.superuser.query<{ name: string }>(
    "select polrelid::regclass::text as name from pg_policy where polname = 'household' order by 1"
  )
  for (const { name } of scoped) {
    const seen = await inHousehold(server.pool, randomUUID(), (client) => client.query(`select 1 from ${name}`))
    assert.equal(seen.rowCount, 0, `another household sees ${name}`)
    const gone = await inHousehold(server.pool, randomUUID(), (client) => client.query(`delete from ${name}`))
    assert.equal(gone.rowCount, 0, `another household deletes from ${name}`)
    assert.equal((await server.pool.query(`select 1 from ${name}`)).rowCount, 0, `no household sees ${name}`)
  }
})
