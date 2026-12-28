import assert from "node:assert/strict"
import { test } from "node:test"
import { RequestError } from "../web/src/api/request.ts"
import { retryOnLimit, wait } from "../web/src/utils/wait.ts"

test("a wait whose signal aborted already rejects at once, so a Pause during a 429 doesn't sit out its wait", async () => {
  const stop = new AbortController()
  stop.abort()

  await assert.rejects(wait(3600, stop.signal))
})

test("only a 429 is called again, after its Retry-After; any other failure goes to the caller", async () => {
  const waits: number[] = []
  let calls = 0
  const answer = await retryOnLimit(
    async () => {
      if (calls++ === 0) throw new RequestError("GET /api/days", { status: 429, retryAfterSeconds: 7 })
      return "read"
    },
    async (seconds) => void waits.push(seconds)
  )

  assert.equal(answer, "read")
  assert.deepEqual(waits, [7])
  await assert.rejects(
    retryOnLimit(
      () => Promise.reject(new RequestError("GET /api/days", { status: 500 })),
      async () => assert.fail("a 500 isn't waited out")
    ),
    RequestError
  )
})
