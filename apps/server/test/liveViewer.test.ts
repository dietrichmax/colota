import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { fromBase64, toBase64Url } from "../web/src/history/bytes.ts"
import { openBlock, type Point } from "../web/src/history/points.ts"
import { hideAfterEnd, type LiveView } from "../web/src/hooks/useLiveView.ts"
import { LIVE_LABEL, liveKeyOf, liveLinkFrom } from "../web/src/live/liveLink.ts"
import { endTime, updatedText } from "../web/src/live/liveText.ts"
import { liveTrack } from "../web/src/live/liveTrack.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v2.json", import.meta.url), "utf8"))
const { live } = fixture

test("the page reads the link from the fragment, the only spelling the server and the phone write", () => {
  const link = liveLinkFrom(live.link)!
  assert.equal(link.id, toBase64Url(fromBase64(live.id)))
  assert.deepEqual(link.key, fromBase64(live.key))
  const [id, key] = live.link.slice("#live=".length).split(".")
  for (const hash of [
    // Cut off while copying, so the page says the link is incomplete instead of reading another link.
    live.link.slice(0, -1),
    `#live=${id}`,
    `#live=${id}.${key}.`,
    // The standard alphabet or padding, which the phone never writes.
    `#live=${id.replace(/-/g, "+")}.${key}`,
    `#live=${id}==.${key}`,
    // The same bytes with other trailing bits would name the same link twice.
    `#live=${id.slice(0, -1)}h.${key}`
  ]) {
    assert.equal(liveLinkFrom(hash), null, hash)
  }
})

test("the link's key opens the shared points, and only under the live label", async () => {
  const link = liveLinkFrom(live.link)!
  const key = await liveKeyOf(link.key)
  const block = fromBase64(live.bytes)
  const points = await openBlock(key, block, LIVE_LABEL)
  assert.deepEqual(
    points.map(({ lat, lon }) => [lat, lon]),
    live.points.map(({ lat, lon }: { lat: number; lon: number }) => [lat, lon])
  )
  // Each link has a key of its own, so a block the server hands to another link's page doesn't open there.
  await assert.rejects(openBlock(await liveKeyOf(new Uint8Array(32)), block, LIVE_LABEL))
  // Nor does a live block pass for a history block.
  await assert.rejects(openBlock(key, block))
})

test("a viewer who can't reach the server stops seeing the location at the link's end, not before", () => {
  const endsAt = "2026-12-22T12:00:00.000Z"
  const end = Date.parse(endsAt)
  const points = [{ at: end / 1000 - 60, lat: 520000000, lon: 130000000 }] as LiveView["points"]
  const shown: LiveView = { points, endsAt, unreadable: 0, ended: false, failed: true, checkedAt: end - 60_000 }

  assert.equal(hideAfterEnd(shown, end - 1), shown)

  const after = hideAfterEnd(shown, end)
  assert.equal(after.ended, true)
  assert.deepEqual(after.points, [])
  assert.equal(hideAfterEnd({ ...after, failed: true }, end + 30_000).ended, true, "a later failure keeps it hidden")
})

test("a viewer sees no line where the phone recorded nothing, since nobody knows the way it took", () => {
  // Every minute about 111 m further north; `from` is the minute of the first point.
  const drive = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({
      at: (from + i) * 60,
      lat: 520000000 + (from + i) * 10000,
      lon: 130000000
    }))
  const minutes = (points: object[]) =>
    liveTrack(points as Point[]).map(({ trip }) => trip.locations.map(({ timestamp }) => timestamp / 60))

  assert.deepEqual(minutes([...drive(0, 3), ...drive(17, 3)]), [
    [0, 1, 2],
    [17, 18, 19]
  ])
  const standing = drive(0, 3).map((point) => ({ ...point, lat: 520000000 }))
  assert.deepEqual(minutes(standing), [], "standing still draws no scribble")
})

test("the age of the last point shows when the phone stopped sending", () => {
  const now = Date.UTC(2026, 11, 11, 12)
  const before = (seconds: number) => now / 1000 - seconds
  assert.equal(updatedText(null, now), "No location yet")
  assert.equal(updatedText(before(30), now), "Updated just now")
  assert.equal(updatedText(before(5 * 60), now), "Updated 5 min ago")
  assert.equal(updatedText(before(3 * 3600 + 59 * 60), now), "Updated 3 h ago")
})

test("the end names its weekday only when it isn't today, so a link over midnight doesn't read as ending earlier", () => {
  const now = new Date(2026, 11, 11, 20).getTime()
  const today = new Date(2026, 11, 11, 23, 30)
  const tomorrow = new Date(2026, 11, 12, 4, 30)
  const time = (at: Date) => at.toLocaleTimeString(undefined, { timeStyle: "short" })
  assert.equal(endTime(today.toISOString(), now), time(today))
  const ending = endTime(tomorrow.toISOString(), now)
  assert.ok(ending.endsWith(` ${time(tomorrow)}`) && ending !== time(tomorrow), ending)
})
