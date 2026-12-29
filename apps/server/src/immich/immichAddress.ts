/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lookup } from "node:dns/promises"
import ipaddr from "ipaddr.js"
import type { Pool } from "pg"
import { failure } from "../errors.ts"
import { immichVersion } from "./immichClient.ts"

/** Where this server reaches Immich, and where browsers open it, null when admins gave no address for that. */
export type Immich = { address: string; openAddress: string | null }

export async function readImmich(pool: Pool): Promise<Immich | null> {
  const { rows } = await pool.query<Immich>(
    `select immich_address as address, immich_open_address as "openAddress" from setup where immich_address is not null`
  )
  return rows[0] ?? null
}

export async function storeImmich(pool: Pool, immich: Immich | null): Promise<void> {
  await pool.query("update setup set immich_address = $1, immich_open_address = $2", [
    immich?.address ?? null,
    immich?.openAddress ?? null
  ])
}

// Link-local is left out: 169.254.169.254 gives away a cloud server's own credentials.
const LOCAL_RANGES = ["loopback", "private", "uniqueLocal", "carrierGradeNat"]

async function isLocal(host: string): Promise<boolean> {
  const found = await lookup(host.replace(/^\[|\]$/g, ""), { all: true }).catch(() => {
    throw failure(400, "This address can't be found")
  })
  return found.every(({ address }) => LOCAL_RANGES.includes(ipaddr.process(address).range()))
}

/** Refuses an address where no Immich answers that this server works with, or that would send the keys unencrypted. */
export async function checkImmich(address: string): Promise<void> {
  const { protocol, hostname } = new URL(address)
  if (protocol === "http:" && !(await isLocal(hostname))) {
    throw failure(400, "Outside your own network the address needs https://")
  }
  const { major, minor } = await immichVersion(address).catch((error: Error) => {
    throw failure(400, error.message)
  })
  // The first one with the search `immichPhotos` uses.
  if (major < 3 || (major === 3 && minor < 2)) {
    throw failure(400, `Colota Server needs Immich 3.2 or newer, this one is ${major}.${minor}`)
  }
}
