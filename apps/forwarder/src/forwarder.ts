import type { LoadedTarget, Target } from "./targets"
import { transformPayload, type ColotaPayload } from "./transform"
import { headerValue, maskUrl, maskWebhookId, sanitizeLogValue, targetHost } from "./utils"

const FORWARD_TIMEOUT = Number(process.env.FORWARD_TIMEOUT_MS) || 30_000
const DEFAULT_SPLIT_CONCURRENCY = Number(process.env.SPLIT_CONCURRENCY) || 1
const DEFAULT_SPLIT_DELAY_MS = Number(process.env.SPLIT_DELAY_MS) || 0

export interface OverlandEnvelope {
  locations: unknown[]
  transitions?: unknown[] // Colota's geofence events, for overland targets only
  device_id?: string
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export interface TargetStats {
  target: number // the n in TARGET_n
  host: string // host:port only — this is exposed over /health
  ok: number
  failed: number
  lastOkAt?: string
  lastFailAt?: string
  lastError?: string
}

const stats = new Map<Target, Omit<TargetStats, "target" | "host">>()

function record(target: Target, error?: string): void {
  let s = stats.get(target)
  if (!s) {
    s = { ok: 0, failed: 0 }
    stats.set(target, s)
  }
  const now = new Date().toISOString()
  if (error === undefined) {
    s.ok++
    s.lastOkAt = now
  } else {
    s.failed++
    s.lastFailAt = now
    s.lastError = error
  }
}

/** Delivery counters per configured target, in config order. */
export function getDeliveryStats(targets: LoadedTarget[]): TargetStats[] {
  return targets.map((t) => {
    const s = stats.get(t) ?? { ok: 0, failed: 0 }
    return { target: t.n, host: targetHost(t.url), ...s }
  })
}

/** An error's code or name. Its message can quote a header value, and /health shows this. */
function errorReason(err: unknown): string {
  const code = (err as { cause?: { code?: unknown } })?.cause?.code
  return typeof code === "string" ? code : err instanceof Error ? err.name : "Error"
}

/** The first chunk of a response body. The rest stays unread, since a target decides how long it is. */
async function bodyStart(res: Response): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) return ""
  const { value } = await reader.read()
  await reader.cancel()
  return new TextDecoder().decode(value).slice(0, 200)
}

async function dispatch(target: Target, url: string, init: RequestInit): Promise<void> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FORWARD_TIMEOUT)
  try {
    // A redirect would send the point to a host the config does not name, so it counts as a failure.
    const res = await fetch(url, { ...init, redirect: "manual", signal: controller.signal })
    if (!res.ok) {
      const text = maskWebhookId(sanitizeLogValue(await bodyStart(res)))
      const hint = res.status >= 300 && res.status < 400 ? " (redirects are not followed)" : ""
      console.warn(`[forwarder] ${maskUrl(target.url)} responded ${res.status}${hint}: ${text}`)
      record(target, `HTTP ${res.status}`)
    } else {
      record(target)
      // An unread body keeps its socket open until the garbage collector finds it.
      await res.body?.cancel().catch(() => {})
    }
  } catch (err) {
    console.error(`[forwarder] Failed to reach ${maskUrl(target.url)}:`, err)
    record(target, errorReason(err))
  } finally {
    clearTimeout(timeout)
  }
}

/** Sends one transformed point to a target. */
async function sendToTarget(target: Target, payload: ColotaPayload): Promise<void> {
  try {
    const defaultGet = target.type === "traccar"
    const isGet = target.method ? target.method === "GET" : defaultGet
    const transformed = transformPayload(payload, target)
    const headers: Record<string, string> = {}
    if (!isGet) headers["Content-Type"] = "application/json"
    if (target.auth) headers["Authorization"] = target.auth
    if (target.type === "owntracks") {
      headers["X-Limit-U"] = headerValue(target.user ?? "colota")
      headers["X-Limit-D"] = headerValue(payload.tid ?? target.device ?? "phone")
    }

    let url = target.url
    if (isGet) {
      const parsed = new URL(target.url)
      // The target URL's own parameters stay, since its key is often one of them.
      for (const [k, v] of Object.entries(transformed)) {
        if (!parsed.searchParams.has(k)) parsed.searchParams.set(k, String(v))
      }
      url = parsed.toString()
    }

    await dispatch(target, url, {
      method: isGet ? "GET" : "POST",
      headers,
      ...(isGet ? {} : { body: JSON.stringify(transformed) })
    })
  } catch (err) {
    // The callers use Promise.allSettled, which would drop this without a log line or a count.
    console.error(`[forwarder] Cannot build the request for ${maskUrl(target.url)}: ${sanitizeLogValue(String(err))}`)
    record(target, errorReason(err))
  }
}

/** POSTs the raw batch to an `overland` target. */
async function sendEnvelopeToTarget(target: Target, envelope: OverlandEnvelope): Promise<void> {
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (target.auth) headers["Authorization"] = target.auth
  await dispatch(target, target.url, { method: "POST", headers, body: JSON.stringify(envelope) })
}

/** Sends a batch as single requests to one target, capped by concurrency + delay. */
async function splitToTarget(target: Target, payloads: ColotaPayload[]): Promise<void> {
  const concurrency = Math.max(1, target.splitConcurrency ?? DEFAULT_SPLIT_CONCURRENCY)
  const delayMs = Math.max(0, target.splitDelayMs ?? DEFAULT_SPLIT_DELAY_MS)

  let index = 0
  const worker = async (): Promise<void> => {
    while (index < payloads.length) {
      const payload = payloads[index++]
      await sendToTarget(target, payload)
      if (delayMs > 0 && index < payloads.length) await sleep(delayMs)
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, payloads.length) }, worker)
  await Promise.all(workers)
}

/** The targets one payload goes to. /locations reports its forwarded count from this too, so the two agree. */
export function targetsFor(targets: Target[], payload: ColotaPayload): Target[] {
  return targets.filter(
    (t) =>
      (!t.filter_tid || payload.tid === t.filter_tid) &&
      // Colota never sends a geofence event in Traccar's GET or JSON format, so neither does the forwarder
      !(payload._type === "transition" && t.type === "traccar")
  )
}

export async function forwardToAll(targets: Target[], payload: ColotaPayload): Promise<void> {
  await Promise.allSettled(targetsFor(targets, payload).map((target) => sendToTarget(target, payload)))
}

/** Fans an Overland batch out by target: */
export async function forwardBatch(
  targets: Target[],
  envelope: OverlandEnvelope,
  payloads: ColotaPayload[]
): Promise<void> {
  const deviceId = envelope.device_id
  const matching = targets.filter((t) => !t.filter_tid || deviceId === t.filter_tid)
  const latest = payloads.length > 0 ? payloads.reduce((a, b) => (b.tst > a.tst ? b : a)) : undefined
  await Promise.allSettled(
    matching.map((target) => {
      if (target.type === "overland") return sendEnvelopeToTarget(target, envelope)
      if (target.batchMode === "latest") return latest ? sendToTarget(target, latest) : Promise.resolve()
      return splitToTarget(target, payloads)
    })
  )
}
