import assert from "node:assert/strict"
import { test } from "node:test"
import { RequestError } from "../web/src/api/request.ts"
import { errorMessage, passwordMessage } from "../web/src/utils/refusedMessage.ts"
import { tooManyAttempts } from "../web/src/utils/tooManyAttempts.ts"

test("a refused password check says whether to retype the password, wait or just try again", () => {
  assert.equal(passwordMessage({ kind: "wrong" }, "Signing in"), "Wrong password.")
  assert.equal(passwordMessage({ kind: "limited", retryAfterSeconds: 300 }, "Signing in"), tooManyAttempts(300))
  assert.equal(passwordMessage({ kind: "failed" }, "Signing in"), "Signing in didn't work. Try again.")
})

test("a dialog tells a used up limit, which only waiting helps, from an error worth another try", async () => {
  const limited = new RequestError("POST /api/trash/empty", { status: 429, retryAfterSeconds: 300 })
  assert.equal(errorMessage(limited, "Emptying the trash"), tooManyAttempts(300))
  assert.equal(
    errorMessage(new TypeError("offline"), "Emptying the trash"),
    "Emptying the trash didn't work. Try again."
  )
})
