import assert from "node:assert/strict"
import { test } from "node:test"
import { PHONE_BODY_BYTES } from "../src/routes/phone.ts"
import type { MailCheck } from "../web/src/api/setup.ts"
import {
  checkNote,
  checksTitle,
  countChecks,
  PHONE_BODY_BYTES as BROWSER_BYTES,
  setupChecks
} from "../web/src/utils/setupChecks.ts"

const healthy = {
  origin: "https://colota.example.com",
  local: false,
  server: { proxy: "trusted" as const, database: "19.0", times: [0, 0], backups: { dir: "/backups", writable: true } },
  clockOffsetMs: 0,
  upload: "ok" as const,
  mail: { mail: "ok" } as MailCheck | null
}

const failedTitles = (input: Partial<typeof healthy> | object) =>
  setupChecks({ ...healthy, ...input })
    .filter((check) => check.ok === false)
    .map((check) => check.title)

test("a server behind a trusted HTTPS proxy with room for a phone's upload passes every check", () => {
  assert.deepEqual(failedTitles({}), [])
})

test("the browser checks the same upload size the server takes, so a proxy that passes lets phones through", () => {
  assert.equal(BROWSER_BYTES, PHONE_BODY_BYTES)
})

test("a proxy that isn't trusted gets the TRUST_PROXY line, with Docker's range for a Docker address", () => {
  const [proxy] = setupChecks({
    ...healthy,
    server: { ...healthy.server, proxy: "untrusted", proxyAddress: "172.18.0.1" }
  }).filter((check) => !check.ok)

  assert.equal(proxy.title, "Reverse proxy")
  assert.equal(proxy.fix?.code, "TRUST_PROXY=172.16.0.0/12", "a Docker address can change when the proxy is recreated")
  const [host] = setupChecks({
    ...healthy,
    server: { ...healthy.server, proxy: "untrusted", proxyAddress: "192.168.1.20" }
  }).filter((check) => check.ok === false)
  assert.equal(host.fix?.code, "TRUST_PROXY=192.168.1.20")
})

test("HTTPS without a forwarded address means a proxy that hides who connects; this computer alone needs none", () => {
  assert.deepEqual(failedTitles({ server: { ...healthy.server, proxy: "none" } }), ["Reverse proxy"])
  assert.deepEqual(
    failedTitles({ origin: "http://localhost:3000", local: true, server: { ...healthy.server, proxy: "none" } }),
    []
  )
})

test("an upload the proxy refuses or cuts off shows the nginx line; a refused check tells nothing either way", () => {
  for (const upload of ["tooLarge", "cutOff"] as const) {
    const [check] = setupChecks({ ...healthy, upload }).filter((check) => check.ok === false)
    assert.equal(check.fix?.code, "client_max_body_size 101m;", "a photo for Immich can be 100 MB")
  }
  for (const upload of ["limited", "failed"] as const) {
    const check = setupChecks({ ...healthy, upload }).find((check) => check.title === "Upload limit")!
    assert.deepEqual([check.ok, check.fix], [undefined, undefined])
  }
})

test("an old database and a clock more than five minutes off fail, a small difference doesn't", () => {
  assert.deepEqual(failedTitles({ server: { ...healthy.server, database: "15.8" } }), ["Database"])
  assert.deepEqual(failedTitles({ clockOffsetMs: 299_000 }), [])
  assert.deepEqual(failedTitles({ clockOffsetMs: 301_000 }), ["Server clock"])
})

test("one failed check says beside the buttons what it breaks, several share one line", () => {
  const note = (input: object) => checkNote(setupChecks({ ...healthy, ...input }))

  assert.equal(note({}), undefined)
  assert.equal(note({ upload: "tooLarge" }), "Phones can't catch up until you raise the limit.")
  assert.equal(note({ upload: "limited" }), undefined, "a check that couldn't tell breaks nothing yet")
  assert.equal(note({ upload: "tooLarge", clockOffsetMs: 7_200_000 }), "Phones may not sync until these are fixed.")
})

test("the title says what is left to do: failures first, then checks that didn't run, and mail left off is neither", () => {
  const title = (input: object) => checksTitle(setupChecks({ ...healthy, ...input }))

  assert.equal(title({}), "Your setup works")
  assert.equal(title({ mail: { mail: "off" } }), "Your setup works")
  assert.equal(title({ upload: "tooLarge" }), "One thing to fix")
  assert.equal(title({ upload: "tooLarge", clockOffsetMs: 7_200_000, mail: null }), "2 things to fix")
  assert.equal(title({ mail: null }), "One check didn't run", "nobody has checked it, so the setup isn't said to work")
  assert.equal(title({ upload: "limited", mail: null }), "2 checks didn't run")
})

test("the clock row itself says what an hour off breaks, since the note only names it when the clock fails alone", () => {
  const clock = setupChecks({ ...healthy, upload: "tooLarge", clockOffsetMs: 7_200_000 }).find(
    (check) => check.title === "Server clock"
  )!
  assert.match(clock.detail, /hour/)
})

const emailRow = (mail: MailCheck | null) => setupChecks({ ...healthy, mail }).find((check) => check.title === "Email")!

test("a backup folder the server can't write fails with the command that hands it over", () => {
  const [backups] = setupChecks({
    ...healthy,
    server: { ...healthy.server, backups: { dir: "/backups", writable: false } }
  }).filter((check) => check.ok === false)

  assert.equal(backups.title, "Backups")
  assert.equal(backups.fix!.code, "sudo chown 65532:65532 backups")
})

test("mail left off is said but not counted, since the server works without it", () => {
  const checks = setupChecks({ ...healthy, mail: { mail: "off" } })

  assert.equal(emailRow({ mail: "off" }).ok, undefined)
  assert.match(emailRow({ mail: "off" }).detail, /COLOTA_SMTP_HOST/)
  assert.deepEqual(countChecks(checks), { passed: 6, total: 6 })
  assert.equal(checkNote(checks), undefined)
})

test("mail set up but failing fails, naming the settings to look at by the mail server's error code", () => {
  assert.match(emailRow({ mail: "failed", mailError: "EAUTH" }).detail, /COLOTA_SMTP_USERNAME and COLOTA_SMTP_PASSWORD/)
  assert.match(emailRow({ mail: "failed", mailError: "ECONNECTION" }).detail, /\(ECONNECTION\).*COLOTA_SMTP_HOST/)
  assert.deepEqual(failedTitles({ mail: { mail: "failed", mailError: "EAUTH" } }), ["Email"])
  assert.equal(
    checkNote(setupChecks({ ...healthy, mail: { mail: "failed" } })),
    "No email arrives when a phone is paired, and Forgot password? mails no reset link."
  )
})

test("a mail check that didn't run tells nothing either way, but still counts as not passed", () => {
  const checks = setupChecks({ ...healthy, mail: null })

  assert.equal(emailRow(null).ok, undefined)
  assert.deepEqual(countChecks(checks), { passed: 6, total: 7 })
})
