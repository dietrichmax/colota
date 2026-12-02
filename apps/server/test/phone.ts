/** A phone and a server, as the block and history tests need them. */
import assert from "node:assert/strict"
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto"
import type { TestContext } from "node:test"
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
export function newPhone(kem = keyPair("x25519").raw) {
  const root = keyPair("ed25519")
  const signer = keyPair("ed25519")
  const card = {
    v: 1,
    account: randomBytes(16).toString("base64"),
    device: randomBytes(16).toString("base64"),
    generation: 1,
    root: root.raw,
    recovery: keyPair("x25519").raw,
    kem,
    sign: signer.raw,
    signer: "root"
  }
  const cardBytes = signed("colota/phone/v1", [Buffer.from(JSON.stringify(card))], root.privateKey)
  return { card, cardBytes, signKey: signer.privateKey, rootKey: root.privateKey }
}
export type Phone = ReturnType<typeof newPhone>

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

/** A block as the phone seals it. The encrypted part is random bytes: the server never opens it. */
export function makeBlock(phone: Phone, fields: BlockFields = {}, key = phone.signKey): Buffer {
  const header = {
    v: 1,
    account: phone.card.account,
    device: phone.card.device,
    generation: 1,
    series: fields.series ?? SERIES,
    day: fields.day ?? TODAY,
    first: fields.first ?? 1,
    last: fields.last ?? fields.first ?? 1,
    kind: fields.kind ?? "sync",
    key: fields.key ?? KEY,
    replaces: (fields.replaces ?? []).map((hash) => hash.toString("base64")),
    sealed: fields.sealed ?? Math.floor(Date.now() / 1000)
  }
  return signed(
    "colota/block/v1",
    [Buffer.from(JSON.stringify(header)), randomBytes(12), randomBytes(fields.size ?? 64)],
    key
  )
}

export function makeCopy(phone: Phone, reader: string, fields: { key?: string; day?: number } = {}): Buffer {
  const header = {
    v: 1,
    account: phone.card.account,
    device: phone.card.device,
    generation: 1,
    key: fields.key ?? KEY,
    day: fields.day ?? TODAY,
    reader
  }
  return signed(
    "colota/key-copy/v1",
    [Buffer.from(JSON.stringify(header)), randomBytes(32), randomBytes(48)],
    phone.signKey
  )
}

export const SERIES = randomBytes(16).toString("base64")
export const KEY = randomBytes(16).toString("base64")
export const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest()

/** Anna sets up the server, pairs her phone and registers its keys. */
export async function start(t: TestContext, options?: Parameters<typeof buildApp>[1]) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool, options)
  t.after(() => app.close())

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
  const phone = newPhone()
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
