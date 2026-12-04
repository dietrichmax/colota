import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { deriveLoginKey } from "../web/src/password/derive.ts"
import { isShortPassword } from "../web/src/password/rules.ts"

const { password: vector } = JSON.parse(
  readFileSync(new URL("../../../fixtures/server/v1.json", import.meta.url), "utf8")
)

test("the browser derives the login key of fixtures/server, whatever the Unicode form of the password or the case of the email", () => {
  assert.notEqual(vector.password, vector.password.normalize("NFC"))

  assert.equal(deriveLoginKey(vector.email, vector.password), vector.loginKey)
  assert.equal(deriveLoginKey(vector.email.toLowerCase(), vector.password.normalize("NFC")), vector.loginKey)
})

test("the 12-character minimum counts letters as typed, so a decomposed accent doesn't make a short password long enough", () => {
  const decomposed = "short passe\u0301"
  assert.equal(decomposed.length, 12)
  assert.equal(isShortPassword(decomposed), true)
  assert.equal(isShortPassword("long enough!"), false)
  assert.equal(isShortPassword("\u{1F512}".repeat(11)), true)
})
