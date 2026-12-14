import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import type { Pool } from "pg"
import { inHousehold } from "../src/db/database.ts"
import { anna, hashOf } from "./phone.ts"
import { wholeHistory } from "./wholeHistory.ts"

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

test("the server stores no password, token or code in any column and shows no row to another household", async (t) => {
  const history = await wholeHistory(t)
  const { server, phone, nextToken, ben, bensNewPassword, bensChangedPassword, bensSession, bensBrowser } = history
  const { bensChangedSession, userAgent, invite, pairing, usedReset, openReset, mailedReset, importToken } = history

  const { stored, unset } = await everythingStored(server.superuser)
  assert.deepEqual(unset, [], "every column holds a value, so the search covers all of them")
  // What is meant to be there is found, as text and as bytes, so the search can find a leak.
  assert.ok(stored.get("account_keys")!.includes(Buffer.from(phone.account, "base64")))
  assert.ok(stored.get("sessions")!.includes(hashOf(Buffer.from(server.session))))

  // Tokens are 32 random bytes as base64url, so a missing hash would store them as text, as bytes or as their hex.
  const tokenForms = (token: string) => {
    const bytes = Buffer.from(token, "base64url")
    return [Buffer.from(token), bytes, Buffer.from(bytes.toString("hex"))]
  }
  const secrets = new Map<string, Buffer[]>([
    ["login key", [Buffer.from(anna.password), Buffer.from(anna.password, "base64")]],
    ["invited person's login key", [Buffer.from(ben.password), Buffer.from(ben.password, "base64")]],
    ["device token", tokenForms(server.token)],
    ["new device token", tokenForms(nextToken)],
    ["invited person's new login key", [Buffer.from(bensNewPassword), Buffer.from(bensNewPassword, "base64")]],
    [
      "invited person's login key after the change",
      [Buffer.from(bensChangedPassword), Buffer.from(bensChangedPassword, "base64")]
    ],
    ["invite token", tokenForms(invite.token)],
    ["used reset token", tokenForms(usedReset.token)],
    ["open reset token", tokenForms(openReset.token)],
    ["mailed reset token", tokenForms(mailedReset)],
    ["pairing code", tokenForms(pairing.code)],
    ["import token", tokenForms(importToken)],
    ["session cookie", tokenForms(server.session)],
    ["browser cookie", tokenForms(server.browser)],
    ["invited person's session cookie after the reset", tokenForms(bensSession)],
    ["invited person's browser cookie after the reset", tokenForms(bensBrowser)],
    ["invited person's session cookie after the change", tokenForms(bensChangedSession)],
    ["User-Agent", [Buffer.from(userAgent), Buffer.from("Gecko")]]
  ])
  for (const [name, forms] of secrets) {
    for (const form of forms) {
      for (const [table, bytes] of stored) assert.ok(!bytes.includes(form), `${table} holds the ${name}`)
    }
  }

  // Only one household can be created through the API, so this asks the database directly.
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
