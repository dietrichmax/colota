/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Pool } from "pg"
import { inHousehold } from "./database.ts"
import type { Device } from "./devices.ts"
import { failure } from "./errors.ts"
import { type Card, isKey, readExact, storedCard, verifySigned } from "./keys.ts"

/** The hashes of one day's blocks, sorted as base64 text, as the new phone vouches for them. */
type Adoption = { v: 1; account: string; device: string; generation: number; day: number; blocks: string[] }
const ADOPTION_ORDER = ["v", "account", "device", "generation", "day", "blocks"] as const

function readAdoption(bytes: Buffer, card: Card): Adoption | undefined {
  const [json] = verifySigned(Buffer.from(card.sign, "base64"), "colota/adoption/v1", bytes, 1) ?? []
  const adoption = json && readExact<Adoption>(json, ADOPTION_ORDER)
  if (
    !adoption ||
    adoption.v !== 1 ||
    adoption.account !== card.account ||
    adoption.device !== card.device ||
    adoption.generation !== card.generation ||
    !Number.isInteger(adoption.day) ||
    !Array.isArray(adoption.blocks)
  ) {
    return undefined
  }
  const { blocks } = adoption
  const valid = blocks.length > 0 && blocks.every((hash, i) => isKey(hash, 32) && (i === 0 || blocks[i - 1] < hash))
  return valid ? adoption : undefined
}

/**
 * A new phone takes over with the recovery key: a card of the next generation with the same root, and one adoption
 * for every day with blocks, which must name exactly the stored blocks. The old phone's device and key copies go, so
 * its key can't add history afterwards.
 */
export function switchPhone(
  pool: Pool,
  device: Device,
  bytes: Buffer,
  card: Card,
  sent: Buffer[]
): Promise<"switched" | "already switched"> {
  const user = device.userId
  const identity = Buffer.from(card.device, "base64")

  return inHousehold(pool, device.householdId, async (client) => {
    // On its own: joined to the card, a switch that committed while this waited would hide the row.
    const locked = await client.query<{ generation: number }>(
      "select generation from account_keys where user_id = $1 for update",
      [user]
    )
    if (!locked.rowCount) throw failure(404, "This account has no keys yet")
    const { rows } = await client.query<{ generation: number; card: Buffer; identity: Buffer | null }>(
      `select c.generation, c.card, d.identity from cards c join devices d on d.id = $2
       where c.user_id = $1 and c.generation = $3`,
      [user, device.id, locked.rows[0].generation]
    )
    const current = rows[0]
    if (!current) throw failure(401, "Unknown device")
    // The answer to an earlier send got lost.
    if (current.card.equals(bytes) && current.identity?.equals(identity)) return "already switched"
    if (current.identity) throw failure(403, "Only a newly paired phone can switch")
    if (card.generation !== current.generation + 1) throw failure(409, "Another phone switched first")
    const old = storedCard(current.card)
    if (card.account !== old.account || card.root !== old.root || card.recovery !== old.recovery) {
      throw failure(400, "This card is not for this account")
    }
    const { rows: earlier } = await client.query<{ card: Buffer }>("select card from cards where user_id = $1", [user])
    const used = new Set(
      earlier.flatMap((row) => {
        const { device, kem, sign } = storedCard(row.card)
        return [device, kem, sign]
      })
    )
    // A found old phone must not come back with keys a thief may know.
    if ([card.device, card.kem, card.sign].some((key) => used.has(key))) {
      throw failure(400, "This card reuses an earlier phone's keys")
    }
    // Only now, so a device that may not switch can't make the server check thousands of signatures.
    const adoptions = sent.map((adoption) => readAdoption(adoption, card))
    if (adoptions.some((adoption) => !adoption)) throw failure(400, "An adoption is not valid")
    const days = (adoptions as Adoption[]).map((adoption) => adoption.day)
    if (new Set(days).size !== days.length) throw failure(400, "A day is adopted twice")

    const { rows: stored } = await client.query<{ day: number; hash: Buffer }>(
      "select day, hash from blocks where user_id = $1",
      [user]
    )
    const history = new Map<number, string[]>()
    for (const row of stored) history.set(row.day, [...(history.get(row.day) ?? []), row.hash.toString("base64")])
    for (const hashes of history.values()) hashes.sort()
    const complete =
      days.length === history.size &&
      (adoptions as Adoption[]).every(
        (adoption) => JSON.stringify(history.get(adoption.day)) === JSON.stringify(adoption.blocks)
      )
    if (!complete) throw failure(409, "The history changed since this phone read it")

    try {
      await client.query(
        "insert into cards (user_id, household_id, generation, device_identity, card) values ($1, $2, $3, $4, $5)",
        [user, device.householdId, card.generation, identity, bytes]
      )
      await client.query("update account_keys set generation = $2 where user_id = $1", [user, card.generation])
      const claimed = await client.query("update devices set identity = $2 where id = $1 and identity is null", [
        device.id,
        identity
      ])
      if (!claimed.rowCount) throw failure(401, "Unknown device")
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw failure(409, "These keys are already in use")
      throw error
    }
    await client.query("delete from adoptions where user_id = $1", [user])
    await client.query(
      "insert into adoptions (user_id, household_id, day, adoption) select $1, $2, unnest($3::int[]), unnest($4::bytea[])",
      [user, device.householdId, days, sent]
    )
    await client.query("delete from key_copies where user_id = $1 and reader = $2", [
      user,
      Buffer.from(old.kem, "base64")
    ])
    await client.query("delete from devices where user_id = $1 and identity = $2", [
      user,
      Buffer.from(old.device, "base64")
    ])
    return "switched"
  })
}
