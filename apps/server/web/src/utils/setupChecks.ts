/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { MailCheck, ServerChecks, UploadCheck } from "../api/setup.ts"

/** The server's `PHONE_BODY_BYTES`: the largest body a phone sends. */
export const PHONE_BODY_BYTES = 4 * 1024 * 1024
const OLDEST_POSTGRES = 16
const CLOCK_TOLERANCE_MS = 5 * 60_000

/**
 * `ok` is missing when the check couldn't tell. A failure says what it breaks. `off` marks something not set up on
 * purpose, which the count leaves out. What passed or is off says so in a few words, which stand beside the title.
 */
export type CheckResult = { title: string; detail: string; fix?: { text: string; code: string } } & (
  { ok?: true; off?: true } | { ok: false; consequence: string }
)

type Input = {
  origin: string
  local: boolean
  server: ServerChecks
  clockOffsetMs: number
  upload: UploadCheck
  mail: MailCheck | null
}

const SHARED_LIMIT = "so everyone who signs in through it shares one limit for wrong passwords."
const LOCKED_OUT = "Wrong passwords from anyone lock out everyone behind your proxy."
const nginx = (code: string) => ({ text: "With nginx, add this line to your site config and check again:", code })

function secureConnection({ origin, local }: Input): CheckResult {
  const title = "Secure connection"
  const { host, protocol } = new URL(origin)
  if (local) return { title, detail: `${host} only works on this computer`, ok: true }
  if (protocol === "https:") return { title, detail: `${host} uses HTTPS`, ok: true }
  return {
    title,
    detail: "Phones need an HTTPS address.",
    ok: false,
    consequence: "Phones outside your network can't connect without HTTPS."
  }
}

function reverseProxy({ local, server }: Input): CheckResult {
  const title = "Reverse proxy"
  if (server.proxy === "trusted") return { title, detail: "set up correctly", ok: true }
  if (server.proxy === "untrusted") {
    // Docker hands out addresses from 172.16.0.0/12 at start, so a recreated proxy container may get another one.
    const docker = /^172\.(1[6-9]|2\d|3[01])\./.test(server.proxyAddress ?? "")
    return {
      title,
      detail: `Colota Server doesn't trust your reverse proxy yet, ${SHARED_LIMIT}`,
      ok: false,
      consequence: LOCKED_OUT,
      fix: {
        text: docker
          ? "Your reverse proxy seems to run in Docker, where its address can change. Put this line into .env and run docker compose up -d:"
          : "Put this line into .env and run docker compose up -d:",
        code: `TRUST_PROXY=${docker ? "172.16.0.0/12" : server.proxyAddress}`
      }
    }
  }
  if (local) return { title, detail: "not used", ok: true }
  return {
    title,
    detail: `Your reverse proxy doesn't tell Colota Server who connects, ${SHARED_LIMIT}`,
    ok: false,
    consequence: LOCKED_OUT,
    fix: nginx("proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;")
  }
}

function uploadLimit({ upload }: Input): CheckResult {
  const title = "Upload limit"
  const why =
    "Phones send that much when they catch up after days offline. If you use Immich, photo uploads need up to 100 MB."
  const fix = nginx("client_max_body_size 101m;")
  const consequence = "Phones can't catch up until you raise the limit."
  switch (upload) {
    case "ok":
      return { title, detail: "4 MB pass through", ok: true }
    case "tooLarge":
      return { title, detail: `Your reverse proxy refuses uploads of 4 MB. ${why}`, ok: false, consequence, fix }
    case "cutOff":
      return {
        title,
        detail: `An upload of 4 MB was cut off, often by a reverse proxy's limit. ${why}`,
        ok: false,
        consequence,
        fix
      }
    case "limited":
      return { title, detail: "Checked too often. Check again in 15 minutes." }
    case "failed":
      return { title, detail: "The upload check didn't work. Check again." }
  }
}

function database({ server }: Input): CheckResult {
  const detail = `PostgreSQL ${server.database}`
  if (Number.parseInt(server.database) >= OLDEST_POSTGRES) return { title: "Database", detail, ok: true }
  return {
    title: "Database",
    detail: `${detail}. Colota Server needs PostgreSQL ${OLDEST_POSTGRES} or newer.`,
    ok: false,
    consequence: `Colota Server may not work on PostgreSQL ${server.database}.`
  }
}

function serverClock({ clockOffsetMs }: Input): CheckResult {
  const title = "Server clock"
  if (Math.abs(clockOffsetMs) <= CLOCK_TOLERANCE_MS) return { title, detail: "matches this computer's", ok: true }
  const minutes = Math.round(Math.abs(clockOffsetMs) / 60_000)
  return {
    title,
    detail: `${minutes} minutes off from this computer's. Let the server set its time automatically. An hour or more off, phones can't restore or delete history.`,
    ok: false,
    consequence: "Phones can't restore or delete history once the clock is an hour off."
  }
}

function backupFolder({ server }: Input): CheckResult {
  const title = "Backups"
  const { dir, writable } = server.backups
  if (writable) return { title, detail: `every day, in ${dir}`, ok: true }
  return {
    title,
    detail: `Colota Server can't write to ${dir}, so it makes no backups.`,
    ok: false,
    consequence: "There are no backups until Colota Server can write to the folder.",
    fix: {
      text: "Give the backups folder beside compose.yml to the server's user, then check again:",
      code: "sudo chown 65532:65532 backups"
    }
  }
}

const MAIL_ERRORS: Record<string, string> = {
  EAUTH: "The mail server refused the login. Check COLOTA_SMTP_USERNAME and COLOTA_SMTP_PASSWORD.",
  ETLS: "The secure connection to the mail server failed. Check COLOTA_SMTP_SECURITY and COLOTA_SMTP_PORT."
}

function email({ mail }: Input): CheckResult {
  const title = "Email"
  if (!mail) return { title, detail: "The email check didn't work. Check again." }
  if (mail.mail === "off") {
    return { title, detail: "off, set COLOTA_SMTP_HOST", off: true }
  }
  if (mail.mail === "ok") return { title, detail: "the mail server takes the login", ok: true }
  return {
    title,
    detail:
      MAIL_ERRORS[mail.mailError ?? ""] ??
      `Colota Server can't reach the mail server (${mail.mailError}). Check COLOTA_SMTP_HOST, COLOTA_SMTP_PORT and COLOTA_SMTP_SECURITY.`,
    ok: false,
    consequence: "No email arrives when a phone is paired, and Forgot password? mails no reset link."
  }
}

/** What the failed checks break, shown beside the buttons: one check says it, several share one line. */
export function checkNote(checks: CheckResult[]): string | undefined {
  const failed = checks.filter((check) => check.ok === false)
  if (failed.length > 1) return "Phones may not sync until these are fixed."
  return failed[0]?.consequence
}

/** Passed checks out of those that count: something off on purpose is neither. */
export function countChecks(checks: CheckResult[]): { passed: number; total: number } {
  const counted = checks.filter((check) => !("off" in check))
  return { passed: counted.filter((check) => check.ok === true).length, total: counted.length }
}

/** The result as the page's title. */
export function checksTitle(checks: CheckResult[]): string {
  const failed = checks.filter((check) => check.ok === false).length
  if (failed) return failed === 1 ? "One thing to fix" : `${failed} things to fix`
  const { passed, total } = countChecks(checks)
  if (passed === total) return "Your setup works"
  return total - passed === 1 ? "One check didn't run" : `${total - passed} checks didn't run`
}

export function setupChecks(input: Input): CheckResult[] {
  return [secureConnection, reverseProxy, uploadLimit, database, serverClock, backupFolder, email].map((check) =>
    check(input)
  )
}
