/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { isIP } from "node:net"
import { readMailSettings, type SmtpVariables } from "./mail/mailSettings.ts"

export const SETUP_TOKEN_MAX = 256
// Decades of history, so only a user who fills the disk on purpose meets it.
const DEFAULT_USER_STORAGE_MB = 10 * 1024

function checkProxies(trustProxy: string) {
  for (const entry of trustProxy.split(",").map((value) => value.trim())) {
    // Fastify would read 1 as 0.0.0.1 and 10.1 as 10.0.0.1.
    if (!isIP(entry.split("/")[0]) && !["loopback", "linklocal", "uniquelocal"].includes(entry)) {
      throw new Error(`TRUST_PROXY needs full addresses, ranges, loopback, linklocal or uniquelocal, not "${entry}"`)
    }
  }
}

const isLoopback = (host: string) => host === "localhost" || host === "[::1]" || /^127(\.\d+){3}$/.test(host)

/** Whether a browser may load from the address: HTTPS, or HTTP to its own machine. */
export const browserLoads = (url: URL) =>
  url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname))

/** The origin of an http:// or https:// address, or undefined when anything follows its host. */
export function originOf(value: string): string | undefined {
  const url = URL.parse(value)
  return url && /^https?:$/.test(url.protocol) && url.href === `${url.origin}/` ? url.origin : undefined
}

export type Settings = {
  /** Addresses or ranges of the reverse proxies, separated by commas. */
  TRUST_PROXY?: string
  COLOTA_SETUP_TOKEN?: string
  /** Most a user may store in blocks. */
  COLOTA_USER_STORAGE_MB?: string
  /** The address the browser opens, which links the server prints start with. */
  COLOTA_URL?: string
  /** Where backups are written and restored from. */
  COLOTA_BACKUP_DIR?: string
} & SmtpVariables

/** What `buildApp` reads from the settings, checked so that nothing is misread. */
export function readSettings(settings: Settings) {
  const { TRUST_PROXY, COLOTA_SETUP_TOKEN, COLOTA_USER_STORAGE_MB, COLOTA_URL } = settings
  if (TRUST_PROXY) checkProxies(TRUST_PROXY)
  if (COLOTA_USER_STORAGE_MB && !/^[1-9][0-9]{0,6}$/.test(COLOTA_USER_STORAGE_MB)) {
    throw new Error("COLOTA_USER_STORAGE_MB needs a whole number of megabytes")
  }
  const userLimit = Number(COLOTA_USER_STORAGE_MB || DEFAULT_USER_STORAGE_MB) * 1024 * 1024
  if (COLOTA_SETUP_TOKEN && COLOTA_SETUP_TOKEN.length > SETUP_TOKEN_MAX) {
    throw new Error(`COLOTA_SETUP_TOKEN can have at most ${SETUP_TOKEN_MAX} characters`)
  }
  const url = COLOTA_URL ? originOf(COLOTA_URL) : undefined
  if (COLOTA_URL && !(url && browserLoads(new URL(url)))) {
    throw new Error(
      "COLOTA_URL needs an https:// address without a path, such as https://colota.example.com, or http:// to this machine"
    )
  }
  const backupDir = settings.COLOTA_BACKUP_DIR || "/backups"
  const mail = readMailSettings(settings)
  return { trustProxy: TRUST_PROXY || false, setupToken: COLOTA_SETUP_TOKEN, userLimit, url, mail, backupDir }
}
