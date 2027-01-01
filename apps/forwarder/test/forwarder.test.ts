import { test, beforeEach, afterEach, mock } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { forwardBatch, forwardToAll, getDeliveryStats, targetsFor, type OverlandEnvelope } from "../src/forwarder"
import type { LoadedTarget, Target } from "../src/targets"
import { overlandFeatureToColota, type ColotaPayload } from "../src/transform"

// Capture outbound requests instead of hitting the network.
const realFetch = globalThis.fetch
type Call = { url: string; method?: string; headers?: Record<string, string>; body: unknown }
let calls: Call[] = []

beforeEach(() => {
  calls = []
  globalThis.fetch = (async (
    url: string | URL,
    init?: { method?: string; headers?: Record<string, string>; body?: string }
  ) => {
    calls.push({
      url: String(url),
      method: init?.method,
      headers: init?.headers,
      body: init?.body ? JSON.parse(init.body) : undefined
    })
    return { ok: true, status: 200, text: async () => "" } as unknown as Response
  }) as typeof fetch
})
afterEach(() => {
  globalThis.fetch = realFetch
})

const pt = (tst: number, lat = 1): ColotaPayload => ({ lat, lon: 2, acc: 5, batt: 90, bs: 2, tst })

test("forwardBatch sends the whole envelope to an overland target once", async () => {
  const targets: Target[] = [{ url: "http://ovl", type: "overland" }]
  const env: OverlandEnvelope = { locations: [{}, {}, {}], device_id: "d" }
  await forwardBatch(targets, env, [pt(1), pt(2), pt(3)])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, "http://ovl")
  assert.equal((calls[0].body as { locations: unknown[] }).locations.length, 3)
})

test("forwardBatch with batchMode=latest sends only the newest point", async () => {
  const targets: Target[] = [{ url: "http://ha", type: "colota", batchMode: "latest" }]
  await forwardBatch(targets, { locations: [], device_id: "d" }, [pt(10, 1), pt(30, 3), pt(20, 2)])
  assert.equal(calls.length, 1)
  assert.equal((calls[0].body as { lat: number }).lat, 3) // newest tst=30 -> lat 3
})

test("forwardBatch splits into one request per point for non-overland targets", async () => {
  const targets: Target[] = [{ url: "http://raw", type: "raw" }]
  await forwardBatch(targets, { locations: [], device_id: "d" }, [pt(1), pt(2), pt(3)])
  assert.equal(calls.length, 3)
})

test("forwardBatch matches filter_tid against device_id once", async () => {
  const targets: Target[] = [
    { url: "http://yes", type: "raw", filter_tid: "d" },
    { url: "http://no", type: "raw", filter_tid: "other" }
  ]
  await forwardBatch(targets, { locations: [], device_id: "d" }, [pt(1)])
  assert.equal(calls.length, 1)
  assert.ok(calls[0].url.startsWith("http://yes"))
})

test("forwardToAll filters single points by payload tid", async () => {
  const targets: Target[] = [
    { url: "http://a", type: "raw" },
    { url: "http://b", type: "raw", filter_tid: "x" }
  ]
  await forwardToAll(targets, { ...pt(1), tid: "y" })
  assert.equal(calls.length, 1)
  assert.ok(calls[0].url.startsWith("http://a"))
})

test("owntracks target receives OwnTracks-shaped body + X-Limit headers", async () => {
  const targets: Target[] = [{ url: "http://ot", type: "owntracks", user: "u1" }]
  await forwardToAll(targets, { ...pt(100), tid: "phone9", alt: 50, bear: 90 })
  const c = calls[0]
  const body = c.body as Record<string, unknown>
  assert.equal(c.method, "POST")
  assert.equal(body._type, "location")
  assert.equal(body.tid, "phone9")
  assert.equal(body.cog, 90) // bear -> cog
  assert.equal(body.alt, 50)
  assert.equal(c.headers?.["X-Limit-U"], "u1")
  assert.equal(c.headers?.["X-Limit-D"], "phone9") // payload tid wins over target.device
})

test("owntracks headers carry names in any script, so each phone stays its own tracker", async () => {
  // Home Assistant names the tracker after these two headers and reads them as UTF-8
  const target: Target = { url: "http://ot", type: "owntracks", user: "Макс" }
  for (const tid of ["Мой телефон", "我的手机"]) await forwardToAll([target], { ...pt(100), tid })
  // Headers throws on characters outside Latin-1, as fetch does
  const sent = (name: string) =>
    calls.map((c) => Buffer.from(new Headers(c.headers).get(name)!, "latin1").toString("utf8"))
  assert.deepEqual(sent("X-Limit-U"), ["Макс", "Макс"])
  assert.deepEqual(sent("X-Limit-D"), ["Мой телефон", "我的手机"])
})

test("a Latin-1 name keeps its bytes, because other bytes would be a new tracker in Home Assistant", async () => {
  await forwardToAll([{ url: "http://ot", type: "owntracks" }], { ...pt(100), tid: "Zoë" })
  assert.equal(new Headers(calls[0].headers).get("X-Limit-D"), "Zoë")
})

test("traccar target sends a GET with OsmAnd query params and no body", async () => {
  const targets: Target[] = [{ url: "http://trc", type: "traccar", tid: "dev1" }]
  await forwardToAll(targets, pt(100))
  const c = calls[0]
  assert.equal(c.method, "GET")
  assert.equal(c.body, undefined)
  assert.match(c.url, /[?&]id=dev1\b/)
  assert.match(c.url, /[?&]lat=1\b/)
  assert.match(c.url, /[?&]timestamp=100\b/)
})

test("traccar GET keeps a query string the target URL already has", async () => {
  // concatenating "?" would make the token's value "abc?id=dev1", so auth would fail
  const targets: Target[] = [{ url: "http://trc/ingest?token=abc", type: "traccar", tid: "dev1" }]
  await forwardToAll(targets, pt(100))
  const url = new URL(calls[0].url)
  assert.equal(url.searchParams.get("token"), "abc")
  assert.equal(url.searchParams.get("id"), "dev1")
})

test("a key in the request body never replaces a parameter of the target URL", async () => {
  // a GET target carries its credential in the query, and a passthrough target takes every body key
  const targets: Target[] = [{ url: "http://get/in?api_key=configured", type: "raw", method: "GET" }]
  await forwardToAll(targets, { ...pt(100), api_key: "from-the-body" } as ColotaPayload)
  const url = new URL(calls[0].url)
  assert.deepEqual(url.searchParams.getAll("api_key"), ["configured"])
  assert.equal(url.searchParams.get("tst"), "100") // the point still goes out
})

test("an id in a Traccar target URL goes out instead of the target's or the point's tid", async () => {
  // the rule above holds for every GET target, and the docs tell Traccar users what it means for them
  const targets: Target[] = [{ url: "http://trc/?id=from-url", type: "traccar", tid: "dev1" }]
  await forwardToAll(targets, { ...pt(100), tid: "phone" })
  assert.deepEqual(new URL(calls[0].url).searchParams.getAll("id"), ["from-url"])
})

test("traccar POST target sends Traccar JSON, no X-Limit headers", async () => {
  const targets: Target[] = [{ url: "http://trc", type: "traccar", method: "POST", tid: "dev1" }]
  await forwardToAll(targets, pt(100))
  const c = calls[0]
  const body = c.body as { device_id: string; location: { coords: Record<string, number> } }
  assert.equal(c.method, "POST")
  assert.equal(body.device_id, "dev1")
  assert.equal(body.location.coords.latitude, 1)
  assert.equal(c.headers?.["X-Limit-U"], undefined) // only owntracks sets these
})

test("passthrough targets (raw/colota/geopulse) POST the payload unchanged", async () => {
  const targets: Target[] = [{ url: "http://raw", type: "colota" }]
  await forwardToAll(targets, { ...pt(100), alt: 5 })
  const c = calls[0]
  assert.equal(c.method, "POST")
  assert.equal(c.headers?.["Content-Type"], "application/json")
  assert.deepEqual(c.body, { lat: 1, lon: 2, acc: 5, batt: 90, bs: 2, tst: 100, alt: 5 })
})

test("a geofence event goes to owntracks and passthrough targets, never to traccar", async () => {
  const targets: Target[] = [
    { url: "http://ot", type: "owntracks" },
    { url: "http://trc-get", type: "traccar" },
    { url: "http://trc-post", type: "traccar", method: "POST" },
    { url: "http://col", type: "colota" }
  ]
  const event: ColotaPayload = { ...pt(100), _type: "transition", event: "leave", desc: "Home", t: "c", wtst: 50 }
  await forwardToAll(targets, event)
  // Colota sends no events in Traccar's formats; forwarded, each one became a duplicate point there
  assert.deepEqual(calls.map((c) => c.url).sort(), ["http://col", "http://ot"])
  assert.equal((calls.find((c) => c.url === "http://col")!.body as ColotaPayload)._type, "transition")
  assert.equal(targetsFor(targets, event).length, 2) // the forwarded count /locations reports
})

test("forwards the Authorization header when target.auth is set", async () => {
  await forwardToAll([{ url: "http://a", type: "raw", auth: "Bearer xyz" }], pt(1))
  assert.equal(calls[0].headers?.["Authorization"], "Bearer xyz")
})

test("delivery stats count a successful forward", async () => {
  const target: LoadedTarget = { n: 1, url: "http://stats-ok", type: "raw" }
  await forwardToAll([target], pt(1))
  const s = getDeliveryStats([target])[0]
  assert.equal(s.ok, 1)
  assert.equal(s.failed, 0)
  assert.ok(s.lastOkAt)
})

test("a target that rejects the point is counted as failed", async () => {
  // the client was already told "Accepted" — this counter is the only place the failure surfaces
  globalThis.fetch = (async () => ({ ok: false, status: 401, text: async () => "denied" })) as unknown as typeof fetch
  const target: LoadedTarget = { n: 1, url: "http://stats-401", type: "raw" }
  await forwardToAll([target], pt(1))
  const s = getDeliveryStats([target])[0]
  assert.equal(s.failed, 1)
  assert.equal(s.lastError, "HTTP 401") // status only, never the response body
})

test("a rejected point is logged without the Home Assistant webhook id, even when the target echoes it", async () => {
  // the warn line carries the masked URL and the response body, and either can hold the id
  globalThis.fetch = (async () =>
    new Response("Cannot POST /api/webhook/hook-secret", { status: 404 })) as unknown as typeof fetch
  const warn = mock.method(console, "warn", () => {})
  try {
    const target: Target = { url: "http://ha-404:8123/api/webhook/hook-secret", type: "raw" }
    await forwardToAll([target], pt(1))
    const line = warn.mock.calls.map((c) => c.arguments.join(" ")).join("\n")
    assert.match(line, /ha-404:8123\/api\/webhook\/\*\*\* responded 404: Cannot POST \/api\/webhook\/\*\*\*/)
    assert.doesNotMatch(line, /hook-secret/)
  } finally {
    warn.mock.restore()
  }
})

test("a failure is recorded by its name, never by its message", async () => {
  // these counters are served over /health, and fetch quotes a header value it refuses in its message
  globalThis.fetch = (async () => {
    throw new TypeError('Headers.append: "Bearer SECRET" is an invalid header value.')
  }) as unknown as typeof fetch
  const error = mock.method(console, "error", () => {})
  const target: LoadedTarget = { n: 1, url: "http://stats-down/api?api_key=SECRET", type: "raw" }
  try {
    await forwardToAll([target], pt(1))
  } finally {
    error.mock.restore()
  }
  const s = getDeliveryStats([target])[0]
  assert.equal(s.failed, 1)
  assert.equal(s.lastError, "TypeError")
  assert.equal(s.host, "stats-down") // host only, so no path or query can leak
})

/** A response whose body never ends, with what the forwarder did to it. */
function endlessResponse(status: number): { res: Response; seen: { chunks: number; cancelled: boolean } } {
  const seen = { chunks: 0, cancelled: false }
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller): void {
        seen.chunks++
        controller.enqueue(new TextEncoder().encode("denied "))
      },
      cancel(): void {
        seen.cancelled = true
      }
    },
    { highWaterMark: 0 }
  )
  return { res: new Response(body, { status }), seen }
}

test("only the start of a target's error answer is read", async () => {
  // reading it to the end lets one target fill the forwarder's memory, and every point in flight is lost
  const { res, seen } = endlessResponse(500)
  globalThis.fetch = (async () => res) as unknown as typeof fetch
  const warn = mock.method(console, "warn", () => {})
  try {
    await forwardToAll([{ url: "http://endless-500", type: "raw" }], pt(1))
    assert.match(warn.mock.calls[0].arguments.join(" "), /responded 500: denied/)
  } finally {
    warn.mock.restore()
  }
  assert.equal(seen.chunks, 1)
  assert.equal(seen.cancelled, true)
})

test("the answer to a delivered point is dropped unread", async () => {
  // a body left open keeps its socket until the garbage collector finds it
  const { res, seen } = endlessResponse(200)
  globalThis.fetch = (async () => res) as unknown as typeof fetch
  const target: LoadedTarget = { n: 1, url: "http://endless-200", type: "raw" }
  await forwardToAll([target], pt(1))
  assert.equal(seen.chunks, 0)
  assert.equal(seen.cancelled, true)
  assert.equal(getDeliveryStats([target])[0].ok, 1)
})

test("a redirect is a failed delivery and the point reaches no other host", async () => {
  // following it would hand the point to whatever host the target names, inside the forwarder's network too
  globalThis.fetch = realFetch
  let elsewhere = 0
  const other = createServer((_req, res) => {
    elsewhere++
    res.end()
  })
  const redirecting = createServer((req, res) => {
    req.resume()
    res.writeHead(307, { location: `http://localhost:${(other.address() as AddressInfo).port}/` }).end()
  })
  for (const s of [other, redirecting]) await new Promise<void>((resolve) => s.listen(0, "127.0.0.1", () => resolve()))
  const warn = mock.method(console, "warn", () => {})
  const target: LoadedTarget = {
    n: 1,
    url: `http://127.0.0.1:${(redirecting.address() as AddressInfo).port}/`,
    type: "raw"
  }
  try {
    await forwardToAll([target], pt(1))
    assert.match(warn.mock.calls[0].arguments.join(" "), /responded 307 \(redirects are not followed\)/)
  } finally {
    warn.mock.restore()
    other.close()
    redirecting.close()
  }
  assert.equal(elsewhere, 0)
  assert.equal(getDeliveryStats([target])[0].lastError, "HTTP 307")
})

test("a point a target's format cannot take is counted as failed, and the rest of the batch still goes out", async () => {
  // Traccar JSON wants an ISO time, which a tst this large has none of. Without a count here,
  // /locations answers "Accepted" and neither the log nor /health shows the loss.
  const target: LoadedTarget = { n: 1, url: "http://traccar-json", type: "traccar", method: "POST" }
  const error = mock.method(console, "error", () => {})
  try {
    await forwardBatch([target], { locations: [], device_id: "d" }, [pt(1e300), pt(100)])
    assert.match(error.mock.calls[0].arguments.join(" "), /traccar-json\/: RangeError/)
  } finally {
    error.mock.restore()
  }
  const s = getDeliveryStats([target])[0]
  assert.deepEqual([s.ok, s.failed, s.lastError], [1, 1, "RangeError"])
  assert.equal(calls.length, 1)
})

test('a TLS failure records the certificate error code, not "fetch failed"', async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed", {
      cause: Object.assign(new Error("self-signed certificate"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" })
    })
  }) as unknown as typeof fetch
  const target: LoadedTarget = { n: 1, url: "https://stats-tls/api?api_key=SECRET", type: "raw" }
  await forwardToAll([target], pt(1))
  const s = getDeliveryStats([target])[0]
  assert.equal(s.lastError, "DEPTH_ZERO_SELF_SIGNED_CERT")
})

test("delivery stats number targets by their n in TARGET_n", () => {
  // two targets can share a host, so the number is what identifies them
  const a: LoadedTarget = {
    n: 1,
    url: "https://dawarich.example.com/api/v1/owntracks/points?api_key=user1",
    type: "raw"
  }
  const b: LoadedTarget = {
    n: 3,
    url: "https://dawarich.example.com/api/v1/owntracks/points?api_key=user2",
    type: "raw"
  }
  const s = getDeliveryStats([a, b])
  assert.deepEqual(
    s.map((x) => [x.target, x.host]),
    [
      [1, "dawarich.example.com"],
      [3, "dawarich.example.com"]
    ]
  )
})

test("two targets with the same URL keep separate delivery counts", async () => {
  // same server, one entry per phone: a failure for one phone must not show up under the other
  const a: LoadedTarget = { n: 1, url: "http://same", type: "raw", filter_tid: "a" }
  const b: LoadedTarget = { n: 2, url: "http://same", type: "raw", filter_tid: "b" }
  await forwardToAll([a, b], { ...pt(1), tid: "a" })
  assert.deepEqual(
    getDeliveryStats([a, b]).map((s) => s.ok),
    [1, 0]
  )
})

test("a target that has never been reached still appears, with zeros", () => {
  const s = getDeliveryStats([{ n: 1, url: "http://stats-unused", type: "raw" }])[0]
  assert.equal(s.ok, 0)
  assert.equal(s.failed, 0)
  assert.equal(s.lastError, undefined)
})

test("end-to-end: a Colota app Overland batch fans out correctly", async () => {
  const batch = {
    device_id: "pixel8",
    locations: [
      {
        type: "Feature",
        geometry: { type: "Point", coordinates: [11.5761, 48.1372] },
        properties: {
          timestamp: "2026-05-29T10:00:00Z",
          horizontal_accuracy: 5,
          altitude: 520,
          speed: 3.2,
          course: 90,
          battery_level: 0.82,
          battery_state: "charging"
        }
      }
    ]
  }
  const payloads = batch.locations.map((f) => overlandFeatureToColota(f, batch.device_id))
  await forwardBatch(
    [
      { url: "http://dawarich", type: "overland" },
      { url: "http://ha", type: "owntracks" }
    ],
    batch,
    payloads
  )

  // overland target: whole batch forwarded byte-for-byte
  const overlandCall = calls.find((c) => c.url.startsWith("http://dawarich"))!
  assert.deepEqual(overlandCall.body, batch)

  // owntracks target: the Feature is converted to an OwnTracks point
  const ot = calls.find((c) => c.url.startsWith("http://ha"))!.body as Record<string, unknown>
  assert.equal(ot._type, "location")
  assert.equal(ot.lat, 48.1372)
  assert.equal(ot.lon, 11.5761)
  assert.equal(ot.tid, "pixel8")
  assert.equal(ot.batt, 82) // 0.82 -> 82
  assert.equal(ot.bs, 2) // charging -> 2
  assert.equal(ot.alt, 520)
  assert.equal(ot.vel, 3.2)
  assert.equal(ot.cog, 90) // course -> bear -> cog
  assert.equal(ot.tst, Math.floor(Date.parse("2026-05-29T10:00:00Z") / 1000))
})
