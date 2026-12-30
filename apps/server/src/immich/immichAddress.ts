/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lookup } from "node:dns/promises"
import ipaddr from "ipaddr.js"
import type { Pool } from "pg"
import { inScope } from "../db/database.ts"
import { failure } from "../errors.ts"
import { immichVersion } from "./immichClient.ts"

/** The address this server uses for Immich and the one browsers open it at, null when an admin gave none. */
export type Addresses = { address: string; openAddress: string | null }
/** `connection` is a random ID for `address`. A browser sends it with its key, so no key goes to a changed address. */
export type Immich = Addresses & { connection: string }

export async function readImmich(pool: Pool): Promise<Immich | null> {
  const { rows } = await pool.query<Immich>(
    `select immich_address as address, immich_open_address as "openAddress", immich_connection as connection
     from setup where immich_address is not null`
  )
  return rows[0] ?? null
}

/**
 * Stores the addresses, null for none. When `address` changes, also from or to none, `connection` gets a new value and
 * every user's photos list is deleted with the API key in it.
 */
export function storeImmich(pool: Pool, immich: Addresses | null): Promise<void> {
  return inScope(pool, "immich_change", "on", async (client) => {
    const address = immich?.address ?? null
    const { rows } = await client.query<{ address: string | null }>(
      "select immich_address as address from setup for update"
    )
    const same = rows[0]?.address === address
    await client.query(
      `update setup set immich_address = $1, immich_open_address = $2${same ? "" : ", immich_connection = gen_random_uuid()"}`,
      [address, immich?.openAddress ?? null]
    )
    if (!same) await client.query("delete from photos")
  })
}

// Link-local is left out: 169.254.169.254 gives away a cloud server's own credentials.
const LOCAL_RANGES = ["loopback", "private", "uniqueLocal", "carrierGradeNat"]

async function isLocal(host: string): Promise<boolean> {
  const found = await lookup(host.replace(/^\[|\]$/g, ""), { all: true }).catch(() => {
    throw failure(400, "This address can't be found")
  })
  return found.every(({ address }) => LOCAL_RANGES.includes(ipaddr.process(address).range()))
}

/** Refuses an address that would send the keys unencrypted, or where no Immich 3.2 or newer answers. */
export async function checkImmich(address: string): Promise<void> {
  const { protocol, hostname } = new URL(address)
  if (protocol === "http:" && !(await isLocal(hostname))) {
    throw failure(400, "Outside your own network the address needs https://")
  }
  const { major, minor } = await immichVersion(address).catch((error: Error) => {
    throw failure(400, error.message)
  })
  // The first version with the search that `immichPhotos` uses.
  if (major < 3 || (major === 3 && minor < 2)) {
    throw failure(400, `Colota Server needs Immich 3.2 or newer, this one is ${major}.${minor}`)
  }
}
