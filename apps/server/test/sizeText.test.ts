import assert from "node:assert/strict"
import { test } from "node:test"
import { sizeText } from "../web/src/components/sizeText.ts"

test("sizes count in steps of 1024, so the limit reads as the COLOTA_USER_STORAGE_MB it was set to", () => {
  assert.equal(sizeText(1024 * 1024), "1 MB")
  assert.equal(sizeText(1024 * 1024 * 1024), "1 GB")
})

test("small sizes keep one decimal and large ones none, so the number stays short", () => {
  assert.equal(sizeText(0), "0 bytes")
  assert.equal(sizeText(1536), "1.5 KB")
  assert.equal(sizeText(412 * 1024 * 1024 + 300_000), "412 MB")
})
