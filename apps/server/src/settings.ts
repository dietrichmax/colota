/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { isIP } from "node:net"

export const SETUP_TOKEN_MAX = 256

function checkProxies(trustProxy: string) {
  for (const entry of trustProxy.split(",").map((value) => value.trim())) {
    // Fastify would read 1 as 0.0.0.1 and 10.1 as 10.0.0.1.
    if (!isIP(entry.split("/")[0]) && !["loopback", "linklocal", "uniquelocal"].includes(entry)) {
      throw new Error(`TRUST_PROXY needs full addresses, ranges, loopback, linklocal or uniquelocal, not "${entry}"`)
    }
  }
}

export type Settings = {
  /** Addresses or ranges of the reverse proxies, separated by commas. */
  TRUST_PROXY?: string
  COLOTA_SETUP_TOKEN?: string
  /** Most a user may store, blocks and key copies together. No limit when unset. */
  COLOTA_USER_STORAGE_MB?: string
}

/** What `buildApp` reads from the settings, checked so that nothing is misread. */
export function readSettings({ TRUST_PROXY, COLOTA_SETUP_TOKEN, COLOTA_USER_STORAGE_MB }: Settings) {
  if (TRUST_PROXY) checkProxies(TRUST_PROXY)
  if (COLOTA_USER_STORAGE_MB && !/^[1-9][0-9]{0,6}$/.test(COLOTA_USER_STORAGE_MB)) {
    throw new Error("COLOTA_USER_STORAGE_MB needs a whole number of megabytes")
  }
  const userLimit = COLOTA_USER_STORAGE_MB ? Number(COLOTA_USER_STORAGE_MB) * 1024 * 1024 : undefined
  if (COLOTA_SETUP_TOKEN && COLOTA_SETUP_TOKEN.length > SETUP_TOKEN_MAX) {
    throw new Error(`COLOTA_SETUP_TOKEN can have at most ${SETUP_TOKEN_MAX} characters`)
  }
  return { trustProxy: TRUST_PROXY || false, setupToken: COLOTA_SETUP_TOKEN, userLimit }
}
