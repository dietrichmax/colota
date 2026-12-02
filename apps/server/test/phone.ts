/** A phone and a server, as the block and history tests need them. */
import assert from "node:assert/strict"
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto"
import type { TestContext } from "node:test"
import type { FastifyInstance } from "fastify"
import type { Pool } from "pg"
import { buildApp } from "../src/app.ts"
import { migrate } from "../src/database.ts"
import { frame } from "../src/keys.ts"
import { createDatabase } from "./database.ts"

export const anna = { name: "Anna", email: "anna@example.com", password: "correct horse battery" }
export const TODAY = Math.floor(Date.now() / 86_400_000)

export const keyPair = (type: "ed25519" | "x25519") => {
  const { publicKey, privateKey } = generateKeyPairSync(type as "ed25519")
  return { privateKey, raw: Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url").toString("base64") }
}

export function signed(label: string, parts: Buffer[], key: KeyObject): Buffer {
  const body = frame(parts)
  return frame([body, sign(null, frame([Buffer.from(label), body]), key)])
}

/** A phone's keys and card, as setup on the phone makes them. */
export function newPhone(kem = keyPair("x25519").raw, recovery = keyPair("x25519").raw) {
  const root = keyPair("ed25519")
  const signer = keyPair("ed25519")
  const card = {
    v: 1,
    account: randomBytes(16).toString("base64"),
    device: randomBytes(16).toString("base64"),
    generation: 1,
    root: root.raw,
    recovery,
    kem,
    sign: signer.raw,
    signer: "root"
  }
  const cardBytes = signed("colota/phone/v1", [Buffer.from(JSON.stringify(card))], root.privateKey)
  return { card, cardBytes, signKey: signer.privateKey, rootKey: root.privateKey }
}
export type Phone = ReturnType<typeof newPhone>

/** The phone that takes over with the recovery key: the next generation, with the same account, root and recovery. */
export function nextPhone(phone: Phone, changes: Partial<Phone["card"]> = {}): Phone {
  const signer = keyPair("ed25519")
  const card = {
    ...phone.card,
    device: randomBytes(16).toString("base64"),
    generation: phone.card.generation + 1,
    kem: keyPair("x25519").raw,
    sign: signer.raw,
    ...changes
  }
  const cardBytes = signed("colota/phone/v1", [Buffer.from(JSON.stringify(card))], phone.rootKey)
  return { card, cardBytes, signKey: signer.privateKey, rootKey: phone.rootKey }
}

/** What the new phone signs for one day: the hashes of the blocks it found, sorted. */
export function makeAdoption(phone: Phone, day: number, blocks: string[], key = phone.signKey): Buffer {
  const adoption = {
    v: 1,
    account: phone.card.account,
    device: phone.card.device,
    generation: phone.card.generation,
    day,
    blocks
  }
  return signed("colota/adoption/v1", [Buffer.from(JSON.stringify(adoption))], key)
}

type BlockFields = {
  series?: string
  day?: number
  first?: number
  last?: number
  kind?: string
  key?: string
  replaces?: Buffer[]
  sealed?: number
  size?: number
}

export function blockHeader(phone: Phone, fields: BlockFields = {}): Buffer {
  const header = {
    v: 1,
    account: phone.card.account,
    device: phone.card.device,
    generation: phone.card.generation,
    series: fields.series ?? SERIES,
    day: fields.day ?? TODAY,
    first: fields.first ?? 1,
    last: fields.last ?? fields.first ?? 1,
    kind: fields.kind ?? "sync",
    key: fields.key ?? KEY,
    replaces: (fields.replaces ?? []).map((hash) => hash.toString("base64")),
    sealed: fields.sealed ?? Math.floor(Date.now() / 1000)
  }
  return Buffer.from(JSON.stringify(header))
}

/** A block as the phone seals it. The encrypted part is random bytes: the server never opens it. */
export function makeBlock(phone: Phone, fields: BlockFields = {}, key = phone.signKey): Buffer {
  return signed("colota/block/v1", [blockHeader(phone, fields), randomBytes(12), randomBytes(fields.size ?? 64)], key)
}

export function copyHeader(phone: Phone, reader: string, fields: { key?: string; day?: number } = {}): Buffer {
  const header = {
    v: 1,
    account: phone.card.account,
    device: phone.card.device,
    generation: phone.card.generation,
    key: fields.key ?? KEY,
    day: fields.day ?? TODAY,
    reader
  }
  return Buffer.from(JSON.stringify(header))
}

export function makeCopy(phone: Phone, reader: string, fields: { key?: string; day?: number } = {}): Buffer {
  return signed(
    "colota/key-copy/v1",
    [copyHeader(phone, reader, fields), randomBytes(32), randomBytes(48)],
    phone.signKey
  )
}

/** What a new phone holding the recovery key signs to read for a switch. */
export function readRequest(phone: Phone, device: string, changes: object = {}, key = phone.rootKey) {
  const request = { v: 1, account: phone.card.account, device, until: Math.floor(Date.now() / 1000) + 600, ...changes }
  return signed("colota/read/v1", [Buffer.from(JSON.stringify(request))], key).toString("base64")
}

/** What the recording phone signs to delete a range of UTC days. */
export function deleteRequest(phone: Phone, from: number, to: number, changes: object = {}, key = phone.signKey) {
  const until = Math.floor(Date.now() / 1000) + 600
  const request = { v: 1, account: phone.card.account, device: phone.card.device, from, to, until }
  return signed("colota/delete/v1", [Buffer.from(JSON.stringify({ ...request, ...changes }))], key).toString("base64")
}

export const SERIES = randomBytes(16).toString("base64")
export const KEY = randomBytes(16).toString("base64")
export const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest()

/** Anna sets up the server, pairs her phone and registers its keys. `prepare` runs before the first request. */
export async function start(
  t: TestContext,
  options?: Parameters<typeof buildApp>[1],
  { phone = newPhone(), prepare }: { phone?: Phone; prepare?: (app: FastifyInstance) => void } = {}
) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool, options)
  t.after(() => app.close())
  prepare?.(app)

  const setup = await app.inject({ method: "POST", url: "/api/setup", payload: anna })
  const session = setup.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  const pairPhone = async (name = "Pixel 7") => {
    const { code } = (
      await app.inject({
        method: "POST",
        url: "/api/pairings",
        cookies: { "__Host-session": session },
        payload: { password: anna.password }
      })
    ).json()
    return (await app.inject({ method: "POST", url: "/v1/pair", payload: { code, name } })).json().token as string
  }
  const token = await pairPhone()
  await app.inject({
    method: "POST",
    url: "/v1/account",
    headers: { authorization: `Bearer ${token}` },
    payload: { card: phone.cardBytes.toString("base64") }
  })
  const upload = (payload: object, as = token) =>
    app.inject({ method: "POST", url: "/v1/batches", headers: { authorization: `Bearer ${as}` }, payload })
  const send = async (items: { keyCopies?: Buffer[]; blocks?: Buffer[] }, as = token) => {
    const res = await upload(
      {
        keyCopies: items.keyCopies?.map((item) => item.toString("base64")),
        blocks: items.blocks?.map((item) => item.toString("base64"))
      },
      as
    )
    assert.equal(res.statusCode, 200, res.body)
    return res.json() as { keyCopies: { hash: string; result: string }[]; blocks: { hash: string; result: string }[] }
  }
  const results = async (blocks: Buffer[], as?: string) =>
    (await send({ blocks }, as)).blocks.map((block) => block.result)
  // Both readers of the day key: the phone itself and the recovery key.
  const copies = (key = KEY, day = TODAY) => [
    makeCopy(phone, phone.card.kem, { key, day }),
    makeCopy(phone, phone.card.recovery, { key, day })
  ]
  const remove = async () => {
    const { rows } = await db.superuser.query("select id from devices where name = 'Pixel 7'")
    return app.inject({
      method: "DELETE",
      url: `/api/devices/${rows[0].id}`,
      payload: { password: anna.password },
      cookies: { "__Host-session": session }
    })
  }
  return { ...db, app, phone, token, session, pairPhone, upload, send, results, copies, remove }
}

/**
 * Waits until `count` queries matching `pattern` wait for a lock in this test's database, so a test can line requests
 * up in a known order.
 */
export async function waitingFor(superuser: Pool, pattern: string, count = 1) {
  for (let i = 0; i < 250; i++) {
    const { rowCount } = await superuser.query(
      `select 1 from pg_stat_activity
       where wait_event_type = 'Lock' and datname = current_database() and query like $1`,
      [pattern]
    )
    if (rowCount! >= count) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`Nothing waits for a lock on ${pattern}`)
}
