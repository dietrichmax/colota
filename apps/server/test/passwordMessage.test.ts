import assert from "node:assert/strict"
import { test } from "node:test"
import { passwordMessage } from "../web/src/utils/passwordMessage.ts"
import { tooManyAttempts } from "../web/src/utils/tooManyAttempts.ts"

test("a refused password check says whether to retype the password, wait or just try again", () => {
  assert.equal(passwordMessage({ kind: "wrong" }, "Removing the phone"), "Wrong password.")
  assert.equal(passwordMessage({ kind: "limited", retryAfterSeconds: 300 }, "Removing the phone"), tooManyAttempts(300))
  assert.equal(passwordMessage({ kind: "failed" }, "Removing the phone"), "Removing the phone didn't work. Try again.")
})
