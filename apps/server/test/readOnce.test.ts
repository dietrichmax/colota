import assert from "node:assert/strict"
import { test } from "node:test"
import { readOnce } from "../web/src/utils/readOnce.ts"

test("stepping through days reads the trash once, and again after a read failed", async (t) => {
  const kept = { current: null }
  const read = t.mock.fn(async () => "trash")
  read.mock.mockImplementationOnce(async () => {
    throw new Error("offline")
  })

  await assert.rejects(readOnce(kept, read))
  assert.equal(await readOnce(kept, read), "trash", "a failed read doesn't break the next day")
  assert.equal(await readOnce(kept, read), "trash")
  assert.equal(read.mock.callCount(), 2)
})

test("a read that fails after Try again started a new one leaves the new one kept", async () => {
  const kept: { current: Promise<string> | null } = { current: null }
  let fail = () => {}
  const old = readOnce(kept, () => new Promise((_, reject) => (fail = () => reject(new Error("offline")))))
  kept.current = null
  const next = readOnce(kept, async () => "trash")

  fail()
  await assert.rejects(old)
  assert.equal(kept.current, next)
})
