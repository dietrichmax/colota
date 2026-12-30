/** A phone and a server, as the block and history tests need them. */
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import type { TestContext } from "node:test"
import type { Pool } from "pg"
import { buildApp } from "../src/app.ts"
import { migrate } from "../src/db/database.ts"
import { frame } from "../src/history/bytes.ts"
import type { Mailer } from "../src/mail/mail.ts"
import { createDatabase } from "./database.ts"
import { loginKey } from "./loginKey.ts"

export const anna = { name: "Anna", email: "anna@example.com", password: loginKey("correct horse battery") }
export const TODAY = Math.floor(Date.now() / 86_400_000)

/** What a phone registers: random IDs and a key check, since the server never sees the seed behind it. */
export function newPhone(account = randomBytes(16).toString("base64")) {
  return { account, device: randomBytes(16).toString("base64"), keyCheck: randomBytes(32).toString("base64") }
}
export type Phone = ReturnType<typeof newPhone>

/** The phone that takes over: the same account under a new phone ID. */
export const nextPhone = (phone: Phone): Phone => ({ ...phone, device: randomBytes(16).toString("base64") })

type BlockFields = {
  series?: string
  day?: number
  first?: number
  last?: number
  kind?: string
  replaces?: Buffer[]
  sealed?: number
  size?: number
}

/** A block as the phone seals it. The encrypted part is random bytes: the server never opens it. */
export function makeBlock(phone: Phone, fields: BlockFields = {}): Buffer {
  const header = {
    v: 2,
    account: phone.account,
    device: phone.device,
    series: fields.series ?? SERIES,
    day: fields.day ?? TODAY,
    first: fields.first ?? 1,
    last: fields.last ?? fields.first ?? 1,
    kind: fields.kind ?? "sync",
    replaces: (fields.replaces ?? []).map((hash) => hash.toString("base64")),
    sealed: fields.sealed ?? Math.floor(Date.now() / 1000)
  }
  return frame([Buffer.from(JSON.stringify(header)), randomBytes(12), randomBytes(fields.size ?? 64)])
}

/** A live block as the phone seals it under the link's key, for the link ID as the link spells it. */
export function makeLiveBlock(
  link: string,
  fields: { link?: string; day?: number; sealed?: number; size?: number } = {}
): Buffer {
  const header = {
    v: 1,
    link: fields.link ?? Buffer.from(link, "base64url").toString("base64"),
    day: fields.day ?? TODAY,
    sealed: fields.sealed ?? Math.floor(Date.now() / 1000)
  }
  return frame([Buffer.from(JSON.stringify(header)), randomBytes(12), randomBytes(fields.size ?? 64)])
}

/** Base64 that decodes to `bytes` but isn't their one canonical spelling. */
export function looseBase64(bytes: Buffer): string {
  const text = bytes.toString("base64")
  return text.endsWith("=") ? text.replace(/=+$/, "") : `${text}=`
}

export const SERIES = randomBytes(16).toString("base64")
export const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest()

/** Anna sets up the server, pairs her phone and registers its keys. */
export async function start(
  t: TestContext,
  options?: Parameters<typeof buildApp>[1],
  phone = newPhone(),
  mailer?: Mailer
) {
  const db = await createDatabase()
  t.after(db.drop)
  await migrate(db.pool)
  const app = buildApp(db.pool, options, undefined, mailer)
  t.after(() => app.close())

  const setup = await app.inject({ method: "POST", url: "/api/setup", payload: anna })
  const session = setup.cookies.find((cookie) => cookie.name === "__Host-session")!.value
  const browser = setup.cookies.find((cookie) => cookie.name.startsWith("__Host-browser-"))!.value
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
    payload: phone
  })
  const upload = (payload: object, as = token) =>
    app.inject({ method: "POST", url: "/v1/batches", headers: { authorization: `Bearer ${as}` }, payload })
  const send = async (blocks: Buffer[], as = token) => {
    const res = await upload({ blocks: blocks.map((block) => block.toString("base64")) }, as)
    assert.equal(res.statusCode, 200, res.body)
    return res.json() as { blocks: { hash: string; result: string }[] }
  }
  const results = async (blocks: Buffer[], as?: string) => (await send(blocks, as)).blocks.map((block) => block.result)
  const remove = async () => {
    const { rows } = await db.superuser.query("select id from devices where name = 'Pixel 7'")
    return app.inject({
      method: "DELETE",
      url: `/api/devices/${rows[0].id}`,
      payload: { password: anna.password },
      cookies: { "__Host-session": session }
    })
  }
  return { ...db, app, phone, token, session, browser, pairPhone, upload, send, results, remove }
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
