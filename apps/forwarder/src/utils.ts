export function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && isFinite(v)
}

export function hasFiniteNumbers(obj: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((k) => isFiniteNumber(obj[k]))
}

export function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((s) => typeof s === "string")
}

/** OwnTracks requires event and wtst on a transition, and Colota sends a geofence event as one. */
export function isValidTransition(body: Record<string, unknown>): boolean {
  return (
    (body.event === "enter" || body.event === "leave") &&
    isFiniteNumber(body.wtst) &&
    (body.desc === undefined || typeof body.desc === "string") &&
    (body.t === undefined || typeof body.t === "string")
  )
}

/** Device ids reach outbound headers, so keep them short and printable. */
export function isValidTid(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return false
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return false
  }
  return true
}

/**
 * fetch() throws on characters outside Latin-1, so such a value goes out as its UTF-8 bytes, as Home Assistant reads it.
 * Latin-1 values keep their bytes, because Home Assistant names the tracker after them.
 */
export function headerValue(value: string): string {
  return /[^\x00-\xff]/.test(value) ? Buffer.from(value, "utf8").toString("latin1") : value
}

/** Host and port of a target URL, for identifying it */
export function targetHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** A Home Assistant webhook id is the URL's only credential. Also run over response bodies, which can echo the path. */
export function maskWebhookId(value: string): string {
  return value.replace(/\/api\/webhook\/[^/?#\s"'<]+/g, "/api/webhook/***")
}

/** Renders a target URL for logs. Keeps host and path, drops credentials, webhook ids and query string. */
export function maskUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const creds = parsed.username || parsed.password ? "***@" : ""
    const query = parsed.search ? "?…" : ""
    return `${parsed.protocol}//${creds}${parsed.host}${maskWebhookId(parsed.pathname)}${query}`
  } catch {
    return url
  }
}

/**
 * Method and path of a request for the log, without the API key. Takes paths like "//", which new URL() refuses.
 * Cut to 200 characters, since a request is logged before its key is checked.
 */
export function requestLine(method: string, originalUrl: string): string {
  const [path, ...query] = originalUrl.split("?")
  const params = new URLSearchParams(query.join("?"))
  params.delete("api_key")
  return sanitizeLogValue(`${method} ${path}${params.size > 0 ? `?${params}` : ""}`).slice(0, 200)
}

export function sanitizeLogValue(value: string): string {
  return value.replace(/[\r\n]/g, "")
}
