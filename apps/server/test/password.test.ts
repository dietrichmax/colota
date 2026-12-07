import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { derivePasswordKeys } from "../web/src/password/derive.ts"
import { isShortPassword } from "../web/src/password/rules.ts"

const { password: vector } = JSON.parse(
  readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8")
)

test("the browser derives the login and unlock keys of fixtures/server, whatever the Unicode form of the password or the case of the email", () => {
  assert.notEqual(vector.password, vector.password.normalize("NFC"))
  const keys = { loginKey: vector.loginKey, unlockKey: vector.unlockKey }

  assert.deepEqual(derivePasswordKeys(vector.email, vector.password), keys)
  assert.deepEqual(derivePasswordKeys(vector.email.toLowerCase(), vector.password.normalize("NFC")), keys)
})

test("the 12-character minimum counts letters as typed, so a decomposed accent doesn't make a short password long enough", () => {
  const decomposed = "short passe\u0301"
  assert.equal(decomposed.length, 12)
  assert.equal(isShortPassword(decomposed), true)
  assert.equal(isShortPassword("long enough!"), false)
  assert.equal(isShortPassword("\u{1F512}".repeat(11)), true)
})
