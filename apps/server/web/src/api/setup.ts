/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Backups } from "./backups.ts"
import { getJson, isObject, kindOf, type Limited, resultOf, send, sendJson } from "./request.ts"

/**
 * `restore` is a restore from the setup that runs or failed, a failed one also once the server is set up otherwise; one
 * that ended well leaves a server that needs no setup.
 */
export type SetupStatus = {
  needed: boolean
  needsToken: boolean
  version?: string
  restore?: "running" | "failed" | null
  /** Set up only: whether Forgot password? can mail a link. */
  resetByMail?: boolean
}

/** `busy`: a restore runs or the server was set up meanwhile, which the setup status tells apart. */
export type SetupRefusal = { kind: "wrongToken" } | { kind: "busy" } | Limited | { kind: "failed" }

const SETUP_REFUSALS = { 403: "wrongToken", 409: "busy" } as const

export type SetupResult = { kind: "ok" } | SetupRefusal

export const readSetupStatus = () => getJson<SetupStatus>("/api/setup", isObject)

/** Creates the first account. Takes the login key, never the password itself. */
export async function setUp(account: {
  name: string
  email: string
  loginKey: string
  token?: string
}): Promise<SetupResult> {
  const { name, email, loginKey, token } = account
  const res = await sendJson("/api/setup", { name, email, password: loginKey, ...(token && { token }) })
  return resultOf(res, SETUP_REFUSALS)
}

/** The backups a server without a setup offers to restore, with how its last restore from the setup failed. */
export type SetupBackups = Pick<Backups, "dir" | "files" | "problem" | "restore">

export async function listSetupBackups(token: string): Promise<{ kind: "ok"; backups: SetupBackups } | SetupRefusal> {
  const res = await sendJson("/api/setup/backups", { ...(token && { token }) })
  if (res?.ok) return { kind: "ok", backups: await res.json() }
  return kindOf(res, SETUP_REFUSALS)
}

export async function startSetupRestore(
  name: string,
  token: string
): Promise<{ kind: "ok" } | { kind: "gone" } | SetupRefusal> {
  const res = await sendJson("/api/setup/restore", { name, ...(token && { token }) })
  return kindOf(res, { 202: "ok", ...SETUP_REFUSALS, 404: "gone" })
}

export type ServerChecks = {
  proxy: "none" | "trusted" | "untrusted"
  proxyAddress?: string
  database: string
  /** The server's and the database's clock. */
  times: number[]
  backups: { dir: string; writable: boolean }
}

/** The server's side of the setup check, with when it was asked and answered, to compare the clocks. */
export async function readChecks(): Promise<{ server: ServerChecks; sentAt: number; receivedAt: number }> {
  const sentAt = Date.now()
  const server = await getJson<ServerChecks>("/api/checks", isObject)
  return { server, sentAt, receivedAt: Date.now() }
}

/** Whether the server's mail settings work; `mailError` is the mail server's error code. */
export type MailCheck = { mail: "off" | "ok" | "failed"; mailError?: string }

/** Null when the check itself didn't run, so it tells nothing. */
export async function checkMail(): Promise<MailCheck | null> {
  const res = await send("/api/checks/mail")
  return res?.ok ? await res.json().catch(() => null) : null
}

export type UploadCheck = "ok" | "tooLarge" | "cutOff" | "limited" | "failed"

/** Sends `bytes` that the server drops, to see whether a reverse proxy lets an upload that large through. */
export async function checkUpload(bytes: number): Promise<UploadCheck> {
  const res = await send("/api/checks/upload", {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: new Uint8Array(bytes)
  })
  // A proxy that refuses a large body often closes the connection instead of answering 413.
  if (!res) return "cutOff"
  if (res.ok) return "ok"
  if (res.status === 413) return "tooLarge"
  if (res.status === 429) return "limited"
  return "failed"
}
