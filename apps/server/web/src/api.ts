/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export type Me = { name: string; email: string; role: "admin" | "user"; version: string; sendsMail: boolean }

/** This browser's session ended: signed out here or from another browser, or expired. */
export class SignedOut extends Error {}

/** The problem details of an error response; `errorId` starts the server's log line for it. */
export type Problem = { title?: string; detail?: string; errorId?: string }

type Failure = { status: number | null; retryAfterSeconds?: number | null; problem?: Problem; errorName?: string }

/** A failed request, such as `GET /api/days`, for the page's message and the error report. */
export class RequestError extends Error {
  readonly request: string
  /** Null when fetch rejected, so there was no response. */
  readonly status: number | null
  readonly retryAfterSeconds: number | null
  readonly problem: Problem
  /** Why a successful response couldn't be used, by name only: the message can quote the body. */
  readonly errorName: string | null

  constructor(request: string, { status, retryAfterSeconds = null, problem = {}, errorName }: Failure) {
    super(`${request}: ${status ?? "no response"}`)
    this.request = request
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
    this.problem = problem
    this.errorName = errorName ?? null
  }
}

async function get(request: string, url: string, signal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(url, { signal })
  } catch {
    throw new RequestError(request, { status: null })
  }
}

/** The problem details of an error response, if the server sent them and not a proxy's page. */
async function refusal(request: string, res: Response): Promise<RequestError> {
  const isProblem = res.headers.get("content-type")?.startsWith("application/problem+json")
  const body: Record<string, unknown> = isProblem ? await res.json().catch(() => ({})) : {}
  const text = (key: keyof Problem) => (typeof body[key] === "string" ? { [key]: body[key] } : {})
  return new RequestError(request, {
    status: res.status,
    retryAfterSeconds: res.status === 429 ? limited(res).retryAfterSeconds : null,
    problem: { ...text("title"), ...text("detail"), ...text("errorId") }
  })
}

/** The JSON body of a successful response, if it has the shape `valid` expects. */
async function bodyOf<T>(request: string, res: Response, valid: (body: T) => boolean): Promise<T> {
  try {
    const body: T = await res.json()
    if (!valid(body)) throw new TypeError("Unexpected response")
    return body
  } catch (error) {
    throw new RequestError(request, { status: res.status, errorName: error instanceof Error ? error.name : "Error" })
  }
}

export type LoginResult =
  { kind: "ok" } | { kind: "wrong" } | { kind: "limited"; retryAfterSeconds: number } | { kind: "failed" }

/** The signed-in user, or null without a session. */
export async function readMe(): Promise<Me | null> {
  const res = await fetch("/api/me")
  if (res.status === 401) return null
  if (!res.ok) throw new Error(`/api/me answered ${res.status}`)
  return res.json()
}

/**
 * `restore` is a restore from the setup that runs or failed, a failed one also once the server is set up otherwise; one
 * that ended well leaves a server that needs no setup.
 */
export type SetupStatus = {
  needed: boolean
  needsToken: boolean
  version?: string
  restore?: "running" | "failed" | null
  /** Set up only: whether Forgot password? can mail a link. */
  resetByMail?: boolean
}

/** `busy`: a restore runs or the server was set up meanwhile, which the setup status tells apart. */
export type SetupRefusal =
  { kind: "wrongToken" } | { kind: "busy" } | { kind: "limited"; retryAfterSeconds: number } | { kind: "failed" }

export type SetupResult = { kind: "ok" } | SetupRefusal

async function sendJson(url: string, body: object, method = "POST"): Promise<Response | null> {
  try {
    return await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    })
  } catch {
    return null
  }
}

const limited = (res: Response) => ({
  kind: "limited" as const,
  retryAfterSeconds: Number(res.headers.get("retry-after")) || 60
})

/** Takes the login key, never the password itself. */
export async function logIn(email: string, loginKey: string): Promise<LoginResult> {
  const res = await sendJson("/api/login", { email, password: loginKey })
  if (!res) return { kind: "failed" }
  if (res.ok) return { kind: "ok" }
  if (res.status === 401) return { kind: "wrong" }
  if (res.status === 429) return limited(res)
  return { kind: "failed" }
}

export async function readSetupStatus(): Promise<SetupStatus> {
  const res = await fetch("/api/setup")
  if (!res.ok) throw new Error(`/api/setup answered ${res.status}`)
  return res.json()
}

/** Creates the first account. Takes the login key, never the password itself. */
export async function setUp(account: {
  name: string
  email: string
  loginKey: string
  token?: string
}): Promise<SetupResult> {
  const { name, email, loginKey, token } = account
  const res = await sendJson("/api/setup", { name, email, password: loginKey, ...(token && { token }) })
  return res?.ok ? { kind: "ok" } : setupRefusalOf(res)
}

function setupRefusalOf(res: Response | null): SetupRefusal {
  if (res?.status === 403) return { kind: "wrongToken" }
  if (res?.status === 409) return { kind: "busy" }
  if (res?.status === 429) return limited(res)
  return { kind: "failed" }
}

type Invite = { id: string; expiresAt: string }

export type AcceptResult =
  | { kind: "ok" }
  | { kind: "gone" }
  | { kind: "emailTaken" }
  | { kind: "limited"; retryAfterSeconds: number }
  | { kind: "failed" }

export async function listInvites(): Promise<Invite[]> {
  const res = await fetch("/api/invites")
  if (!res.ok) throw new Error(`/api/invites answered ${res.status}`)
  return res.json()
}

/** The token comes back only here, so the link can be shown once. */
export async function createInvite(): Promise<Invite & { token: string }> {
  const res = await fetch("/api/invites", { method: "POST" })
  if (!res.ok) throw new Error(`/api/invites answered ${res.status}`)
  return res.json()
}

export async function cancelInvite(id: string): Promise<void> {
  const res = await fetch(`/api/invites/${encodeURIComponent(id)}`, { method: "DELETE" })
  // 404: it had expired or was used meanwhile, so it is gone either way.
  if (!res.ok && res.status !== 404) throw new Error(`/api/invites answered ${res.status}`)
}

/** Creates an account from an invite. Takes the login key, never the password itself. */
export async function acceptInvite(account: {
  token: string
  name: string
  email: string
  loginKey: string
}): Promise<AcceptResult> {
  const { token, name, email, loginKey } = account
  const res = await sendJson("/api/invites/accept", { token, name, email, password: loginKey })
  if (!res) return { kind: "failed" }
  if (res.ok) return { kind: "ok" }
  if (res.status === 404) return { kind: "gone" }
  if (res.status === 409) return { kind: "emailTaken" }
  if (res.status === 429) return limited(res)
  return { kind: "failed" }
}

export type WrappedKeyResult =
  | { kind: "ok"; account: string; wrappedKey: string }
  | { kind: "wrong" }
  | { kind: "none" }
  | { kind: "limited"; retryAfterSeconds: number }
  | { kind: "failed" }

/**
 * The recovery key wrapped with the password. Takes the login key, never the password itself. Throws `SignedOut` when
 * the session ended.
 */
export async function fetchWrappedKey(loginKey: string): Promise<WrappedKeyResult> {
  const res = await sendJson("/api/account/wrapped-key", { password: loginKey })
  if (!res) return { kind: "failed" }
  if (res.status === 401) throw new SignedOut()
  if (res.ok) return { kind: "ok", ...(await res.json()) }
  if (res.status === 403) return { kind: "wrong" }
  if (res.status === 404) return { kind: "none" }
  if (res.status === 429) return limited(res)
  return { kind: "failed" }
}

export type Account = {
  account: string
  keyCheck: string
  firstDay: number | null
  lastDay: number | null
  unlockable: boolean
}

/** Null while the account has no keys, before the phone set it up. */
export async function readAccount(): Promise<Account | null> {
  const request = "GET /api/account"
  const res = await get(request, "/api/account")
  if (res.status === 401) throw new SignedOut()
  if (res.status === 404) return null
  if (!res.ok) throw await refusal(request, res)
  return bodyOf<Account>(request, res, (body) => typeof body === "object" && body !== null)
}

type Usage = { id: string; name: string; email: string; used: number; days: number }

export type DiskSpace = { used: number; total: number }

/** Bytes as the upload limit counts them; `household` and `disks` only for admins, `backups` null when it is the server's disk or can't be read. */
type Storage = {
  used: number
  days: number
  limit: number | null
  household: { users: Usage[]; database: number } | null
  disks: { server: DiskSpace | null; backups: DiskSpace | null } | null
}

export async function readStorage(): Promise<Storage> {
  const request = "GET /api/storage"
  const res = await get(request, "/api/storage")
  if (res.status === 401) throw new SignedOut()
  if (!res.ok) throw await refusal(request, res)
  return bodyOf<Storage>(request, res, (body) => typeof body === "object" && body !== null)
}

/**
 * A backup's kind (`scheduled`, `by-hand`, `before-restore`, `before-update` with the version it was made for or one
 * of a later version) and, when only the version that made it or a later one restores it, that version; or why the
 * server can't read it.
 */
export type BackupFile = { name: string; bytes: number; createdAt: string } & (
  { kind: string; restoreWith?: string; updateTo?: string } | { problem: string }
)

/** Every day or every week on `weekday` (0 is Sunday) at `hour` in the server's time zone, or never. */
export type BackupSchedule = { every: "day" | "week" | "off"; weekday: number; hour: number; kept: number }

export type RestoreState = { name: string; startedAt: string } & (
  | { state: "running" }
  | { state: "done"; server: string; createdAt: string; saved?: string }
  | { state: "failed"; message: string }
)

/** A backup by hand while it runs or after it failed. */
type BackupState = { startedAt: string } & ({ state: "running" } | { state: "failed"; message: string })

/** Admins only: the backup folder, the schedule, the last backup by hand and restore and the server's own numbers. */
export type Backups = BackupSchedule & {
  dir: string
  timeZone: string
  files: BackupFile[]
  /** Why the folder can't be read, such as a missing mount. */
  problem: string | null
  lastFailure: { at: string; message: string } | null
  backup: BackupState | null
  restore: RestoreState | null
  server: { startedAt: string; memory: number; database: number; users: number }
}

export async function readBackups(): Promise<Backups> {
  const request = "GET /api/backups"
  const res = await get(request, "/api/backups")
  if (res.status === 401) throw new SignedOut()
  if (!res.ok) throw await refusal(request, res)
  return bodyOf<Backups>(request, res, (body) => typeof body === "object" && body !== null && Array.isArray(body.files))
}

/** Starts a backup by hand; true when one runs now, this one or one started before. */
export async function startBackup(): Promise<boolean> {
  const res = await sendJson("/api/backups", {})
  return res?.status === 202 || res?.status === 409
}

/** Sets when the scheduled backup runs and how many scheduled backups stay; takes the login key. */
export async function saveSchedule(
  schedule: BackupSchedule,
  loginKey: string
): Promise<{ kind: "ok" } | PasswordRefusal> {
  const res = await sendJson("/api/backups/schedule", { ...schedule, password: loginKey }, "PUT")
  return res?.ok ? { kind: "ok" } : refusalOf(res)
}

/** Starts restoring a backup from the folder; takes the login key. */
export async function startRestore(
  name: string,
  loginKey: string
): Promise<{ kind: "ok" } | { kind: "gone" } | { kind: "running" } | PasswordRefusal> {
  const res = await sendJson("/api/backups/restore", { name, password: loginKey })
  if (res?.status === 202) return { kind: "ok" }
  if (res?.status === 404) return { kind: "gone" }
  if (res?.status === 409) return { kind: "running" }
  return refusalOf(res)
}

/** The backups a server without a setup offers to restore, with how its last restore from the setup failed. */
export type SetupBackups = Pick<Backups, "dir" | "files" | "problem" | "restore">

export async function listSetupBackups(token: string): Promise<{ kind: "ok"; backups: SetupBackups } | SetupRefusal> {
  const res = await sendJson("/api/setup/backups", { ...(token && { token }) })
  if (res?.ok) return { kind: "ok", backups: await res.json() }
  return setupRefusalOf(res)
}

export async function startSetupRestore(
  name: string,
  token: string
): Promise<{ kind: "ok" } | { kind: "gone" } | SetupRefusal> {
  const res = await sendJson("/api/setup/restore", { name, ...(token && { token }) })
  if (res?.status === 202) return { kind: "ok" }
  if (res?.status === 404) return { kind: "gone" }
  return setupRefusalOf(res)
}

/** Keeps the sealed recovery key with this session, so the browser opens the history without the password. */
export async function storeKeptKey(keptKey: string): Promise<boolean> {
  const res = await sendJson("/api/session/kept-key", { keptKey }, "PUT")
  return res?.ok ?? false
}

/** Null when this session keeps no key, or no longer: Lock and 7 days end it. */
export async function readKeptKey(): Promise<string | null> {
  const res = await fetch("/api/session/kept-key")
  if (res.status === 401) throw new SignedOut()
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`/api/session/kept-key answered ${res.status}`)
  return (await res.json()).keptKey
}

export async function forgetKeptKey(): Promise<void> {
  const res = await fetch("/api/session/kept-key", { method: "DELETE" })
  if (!res.ok) throw new Error(`/api/session/kept-key answered ${res.status}`)
}

/** Opens this session's QR code for a phone, replacing the one it had. */
export async function openUnlockRequest(): Promise<{ id: string }> {
  const request = "POST /api/unlock-request"
  const res = await sendJson("/api/unlock-request", {})
  if (!res) throw new RequestError(request, { status: null })
  if (res.status === 401) throw new SignedOut()
  if (!res.ok) throw await refusal(request, res)
  return bodyOf<{ id: string }>(request, res, (body) => typeof body?.id === "string")
}

/** The phone's sealed answer, which the server hands over once; `gone` once the code expired or another replaced it. */
type UnlockAnswer = { kind: "sealed"; sealed: string } | { kind: "waiting" } | { kind: "gone" }

export async function readUnlockAnswer(id: string): Promise<UnlockAnswer> {
  const request = "GET /api/unlock-request/:id"
  const res = await get(request, `/api/unlock-request/${encodeURIComponent(id)}`)
  if (res.status === 401) throw new SignedOut()
  if (res.status === 404) return { kind: "gone" }
  if (res.status === 204) return { kind: "waiting" }
  if (!res.ok) throw await refusal(request, res)
  const { sealed } = await bodyOf<{ sealed: string }>(request, res, (body) => typeof body?.sealed === "string")
  return { kind: "sealed", sealed }
}

/** A browser signed in to this account. `id` names it for signing it out and signs nothing in. */
export type BrowserSession = {
  id: string
  label: string | null
  current: boolean
  lastUsedAt: string
  keptUntil: string | null
}

export async function listSessions(): Promise<BrowserSession[]> {
  const res = await fetch("/api/sessions")
  if (!res.ok) throw new Error(`/api/sessions answered ${res.status}`)
  return res.json()
}

/** Signs another browser out at once; its kept key goes with it. */
export async function signOutSession(id: string): Promise<void> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" })
  // 404: it signed out or expired meanwhile, so it is gone either way.
  if (!res.ok && res.status !== 404) throw new Error(`/api/sessions answered ${res.status}`)
}

export type ServerChecks = {
  proxy: "none" | "trusted" | "untrusted"
  proxyAddress?: string
  database: string
  /** The server's and the database's clock. */
  times: number[]
  backups: { dir: string; writable: boolean }
}

/** The server's side of the setup check, with when it was asked and answered, to compare the clocks. */
export async function readChecks(): Promise<{ server: ServerChecks; sentAt: number; receivedAt: number }> {
  const sentAt = Date.now()
  const res = await fetch("/api/checks")
  if (!res.ok) throw new Error(`/api/checks answered ${res.status}`)
  const server: ServerChecks = await res.json()
  return { server, sentAt, receivedAt: Date.now() }
}

/** Whether the server's mail settings work; `mailError` is the mail server's error code. */
export type MailCheck = { mail: "off" | "ok" | "failed"; mailError?: string }

/** Null when the check itself didn't run, so it tells nothing. */
export async function checkMail(): Promise<MailCheck | null> {
  try {
    const res = await fetch("/api/checks/mail")
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

export type UploadCheck = "ok" | "tooLarge" | "cutOff" | "limited" | "failed"

/** Sends `bytes` that the server drops, to see whether a reverse proxy lets an upload that large through. */
export async function checkUpload(bytes: number): Promise<UploadCheck> {
  try {
    const res = await fetch("/api/checks/upload", {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: new Uint8Array(bytes)
    })
    if (res.ok) return "ok"
    if (res.status === 413) return "tooLarge"
    if (res.status === 429) return "limited"
    return "failed"
  } catch {
    // A proxy that refuses a large body often closes the connection instead of answering 413.
    return "cutOff"
  }
}

export type StoredDay = { day: number; inventory: { hash?: string; device?: string; block?: string }[] }

/**
 * Every page of the UTC days from `from` to `to`, with their blocks, or without `blocks` only their hashes. With
 * `summary`, a day with a summary sends that instead of its points, as a year reads them.
 */
export async function readDays(
  from: number,
  to: number,
  signal?: AbortSignal,
  { summary = false, blocks = true } = {}
): Promise<StoredDay[]> {
  const days: StoredDay[] = []
  for (let next: number | null = from; next !== null;) {
    const request = "GET /api/days"
    const res = await get(
      request,
      `/api/days?from=${next}&to=${to}&blocks=${blocks}${summary ? "&summary=true" : ""}`,
      signal
    )
    if (res.status === 401) throw new SignedOut()
    if (!res.ok) throw await refusal(request, res)
    const page = await bodyOf<{ days: StoredDay[]; next: number | null }>(
      request,
      res,
      (body) => Array.isArray(body?.days) && body.days.every((day) => Array.isArray(day?.inventory))
    )
    days.push(...page.days)
    next = page.next
  }
  return days
}

export async function logOut(): Promise<void> {
  const res = await fetch("/api/logout", { method: "POST" })
  // 401: the session had already ended.
  if (!res.ok && res.status !== 401) throw new Error(`/api/logout answered ${res.status}`)
}

/** `identity` is the phone ID its blocks carry as `device`, null until it records; `lastDay` the newest UTC day of them. */
export type Device = {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
  identity: string | null
  lastDay: number | null
  recording: boolean
  mailWhenSilent: boolean
  /** What the phone last said about itself, sealed (FORMATS.md, Device Status); null until it sends one. */
  status: string | null
}

export type PasswordRefusal = { kind: "wrong" } | { kind: "limited"; retryAfterSeconds: number } | { kind: "failed" }

const refusalOf = (res: Response | null): PasswordRefusal =>
  res?.status === 403 ? { kind: "wrong" } : res?.status === 429 ? limited(res) : { kind: "failed" }

export async function listDevices(): Promise<Device[]> {
  const res = await fetch("/api/devices")
  if (!res.ok) throw new Error(`/api/devices answered ${res.status}`)
  return res.json()
}

/**
 * A code a phone trades for its own token within 10 minutes, and when it ends by this browser's clock, which may be off
 * from the server's. Takes the login key, never the password itself.
 */
export async function createPairing(
  loginKey: string
): Promise<{ kind: "ok"; code: string; until: number } | PasswordRefusal> {
  const res = await sendJson("/api/pairings", { password: loginKey })
  if (!res?.ok) return refusalOf(res)
  try {
    const { code, expiresAt }: { code: string; expiresAt: string } = await res.json()
    const served = Date.parse(res.headers.get("date") ?? "")
    return {
      kind: "ok",
      code,
      until: Date.now() + Date.parse(expiresAt) - (Number.isNaN(served) ? Date.now() : served)
    }
  } catch {
    return { kind: "failed" }
  }
}

/** Ends the open pairing code, so one left on screen pairs nothing. Best effort: it ends by itself after 10 minutes. */
export async function cancelPairing(): Promise<void> {
  await fetch("/api/pairings", { method: "DELETE" }).catch(() => {})
}

/** Ends the device's access at once; its history stays. Takes the login key, never the password itself. */
export async function removeDevice(id: string, loginKey: string): Promise<{ kind: "ok" } | PasswordRefusal> {
  const res = await sendJson(`/api/devices/${encodeURIComponent(id)}`, { password: loginKey }, "DELETE")
  // 404: removed meanwhile, from another tab or by a phone switch.
  return res?.ok || res?.status === 404 ? { kind: "ok" } : refusalOf(res)
}

export type Basemap = { style: string; dark: string | null; attribution: string }

/** A map a browser can show in place of the basemap: raster tiles, or a MapLibre style, which ignores the zooms. */
export type MapLayer = {
  id: string
  type: "raster" | "style"
  name: string
  url: string
  attribution: string
  minZoom: number
  maxZoom: number
}

/** What admins set for everyone on the server; without a `map` of theirs maps.mxd.codes is the basemap. */
export type MapSource = { map: Basemap | null; layers: MapLayer[] }

export async function readMap(): Promise<MapSource> {
  const request = "GET /api/map"
  const res = await get(request, "/api/map")
  if (res.status === 401) throw new SignedOut()
  if (!res.ok) throw await refusal(request, res)
  return bodyOf<MapSource>(request, res, (body) => typeof body?.map === "object" && Array.isArray(body.layers))
}

export type MapStoreResult =
  | { kind: "ok" }
  | { kind: "refused"; message: string }
  | { kind: "limited"; retryAfterSeconds: number }
  | { kind: "failed" }

/** Admins only; an empty style brings maps.mxd.codes back. */
export const storeBasemap = (map: { style: string; dark: string; attribution: string }) =>
  storeMap("PUT", "/api/map", map)

/** Admins only; without an `id` the layer is a new one. */
export const storeMapLayer = (id: string | null, layer: Omit<MapLayer, "id">) =>
  id === null ? storeMap("POST", "/api/map/layers", layer) : storeMap("PUT", `/api/map/layers/${id}`, layer)

/** `refused` carries the server's reason. */
async function storeMap(method: "PUT" | "POST", url: string, body: object): Promise<MapStoreResult> {
  const res = await sendJson(url, body, method)
  if (res?.status === 401) throw new SignedOut()
  if (res?.ok) return { kind: "ok" }
  if (res?.status === 400 || res?.status === 404) {
    const { problem } = await refusal(`${method} /api/map`, res)
    if (problem.detail) return { kind: "refused", message: problem.detail }
  }
  return res?.status === 429 ? limited(res) : { kind: "failed" }
}

export async function deleteMapLayer(id: string): Promise<void> {
  const res = await fetch(`/api/map/layers/${id}`, { method: "DELETE" })
  if (res.status === 401) throw new SignedOut()
  if (!res.ok) throw new Error(`/api/map/layers answered ${res.status}`)
}

/** False when it didn't reach the server or was refused, 404 for a phone removed meanwhile included. */
export async function setMailWhenSilent(id: string, on: boolean): Promise<boolean> {
  const res = await sendJson(`/api/devices/${encodeURIComponent(id)}`, { mailWhenSilent: on }, "PATCH")
  return res?.ok ?? false
}

/** A running live link of the user's, with the name of the phone that sends its points. */
type LiveLinkRow = { id: string; device: string; createdAt: string; endsAt: string }

export async function listLiveLinks(): Promise<LiveLinkRow[]> {
  const res = await fetch("/api/live-links")
  if (!res.ok) throw new Error(`/api/live-links answered ${res.status}`)
  return res.json()
}

/** Ends a link at once; the server deletes its points with it. */
export async function endLiveLink(id: string): Promise<void> {
  const res = await fetch(`/api/live-links/${encodeURIComponent(id)}`, { method: "DELETE" })
  // 404: it ended meanwhile, so it is gone either way.
  if (!res.ok && res.status !== 404) throw new Error(`/api/live-links answered ${res.status}`)
}

type LiveBlocks = { endsAt: string; blocks: { number: number; block: string }[]; more: boolean }

/** The blocks a live link holds after `after`, or null once it ended, also for a link that never existed. */
export async function readLiveBlocks(id: string, after: number, signal?: AbortSignal): Promise<LiveBlocks | null> {
  const request = "GET /api/live/:id"
  const res = await get(request, `/api/live/${encodeURIComponent(id)}?after=${after}`, signal)
  if (res.status === 404) return null
  if (!res.ok) throw await refusal(request, res)
  return bodyOf<LiveBlocks>(
    request,
    res,
    (body) => typeof body?.endsAt === "string" && Array.isArray(body.blocks) && typeof body.more === "boolean"
  )
}

/** Local dates whose points are hidden until the phone removes them for good at `purgeAt`. */
export type TrashEntry = { id: string; from: string; to: string; points: number; trashedAt: string; purgeAt: string }

export async function readTrash(): Promise<TrashEntry[]> {
  const request = "GET /api/trash"
  const res = await get(request, "/api/trash")
  if (res.status === 401) throw new SignedOut()
  if (!res.ok) throw await refusal(request, res)
  return bodyOf<TrashEntry[]>(request, res, Array.isArray)
}

/** The new entry, or null when it didn't work. */
export async function moveToTrash(from: string, to: string, points: number): Promise<TrashEntry | null> {
  const res = await sendJson("/api/trash", { from, to, points })
  return res?.ok ? ((await res.json()) as TrashEntry) : null
}

/** "due" once the phone may be removing them, so they can't come back. */
/** False when it didn't reach the server or was refused for a limit; 404 and 409 show in the reloaded list. */
export async function restoreTrash(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/trash/${encodeURIComponent(id)}`, { method: "DELETE" })
    return res.ok || res.status === 404 || res.status === 409
  } catch {
    return false
  }
}

/** A list the browser seals and replaces whole (FORMATS.md), and the field the server carries it in. */
export type ListAddress = { path: "places" | "trip-edits"; field: "places" | "edits" }

/** A sealed list and how many writes it has seen: 0 and null before the first. */
export type StoredList = { version: number; sealed: string | null }

export async function readList({ path, field }: ListAddress): Promise<StoredList> {
  const request = `GET /api/${path}`
  const res = await get(request, `/api/${path}`)
  if (res.status === 401) throw new SignedOut()
  if (!res.ok) throw await refusal(request, res)
  const body = await bodyOf<Record<string, unknown>>(
    request,
    res,
    (body) => Number.isSafeInteger(body?.version) && (body[field] === null || typeof body[field] === "string")
  )
  return { version: body.version as number, sealed: body[field] as string | null }
}

/** The new version, or "changed" when someone stored another list after `version`. */
export async function writeList(
  { path, field }: ListAddress,
  version: number,
  sealed: string
): Promise<number | "changed"> {
  const request = `PUT /api/${path}`
  const res = await sendJson(`/api/${path}`, { version, [field]: sealed }, "PUT")
  if (!res) throw new RequestError(request, { status: null })
  if (res.status === 401) throw new SignedOut()
  if (res.status === 409) return "changed"
  if (!res.ok) throw await refusal(request, res)
  return (await bodyOf<{ version: number }>(request, res, (body) => Number.isSafeInteger(body?.version))).version
}

/** Takes the login key, never the password itself. */
export async function emptyTrash(loginKey: string): Promise<{ kind: "ok" } | PasswordRefusal> {
  const res = await sendJson("/api/trash/empty", { password: loginKey })
  return res?.ok ? { kind: "ok" } : refusalOf(res)
}

/**
 * A new import for this browser: its blocks carry the returned ID as their device, and only its token uploads them, so
 * keep it in memory. Takes the login key.
 */
export async function createImport(
  loginKey: string
): Promise<{ kind: "ok"; id: string; token: string } | PasswordRefusal> {
  const res = await sendJson("/api/imports", { password: loginKey })
  if (!res?.ok) return refusalOf(res)
  try {
    const { id, token }: { id: string; token: string } = await res.json()
    return { kind: "ok", id, token }
  } catch {
    return { kind: "failed" }
  }
}

export type UploadResult =
  "stored" | "already_stored" | "deleted" | "overlap" | "too_big" | "out_of_range" | "over_quota" | "invalid"

/**
 * Sends sealed blocks of an import; the answer keeps their order. It takes no signal: a batch the server stores after
 * the page stopped waiting would be sealed again in a new series on Continue.
 */
export async function uploadImportBatch(token: string, blocks: string[]): Promise<UploadResult[]> {
  const request = "POST /api/imports/batches"
  let res: Response
  try {
    res = await fetch("/api/imports/batches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, blocks })
    })
  } catch {
    throw new RequestError(request, { status: null })
  }
  if (res.status === 401) throw new SignedOut()
  if (!res.ok) throw await refusal(request, res)
  const body = await bodyOf<{ blocks: { result: UploadResult }[] }>(
    request,
    res,
    (body) => Array.isArray(body?.blocks) && body.blocks.length === blocks.length
  )
  return body.blocks.map((block) => block.result)
}

export type User = { id: string; name: string; email: string; role: "admin" | "user" }

export async function listUsers(): Promise<User[]> {
  const res = await fetch("/api/users")
  if (!res.ok) throw new Error(`/api/users answered ${res.status}`)
  return res.json()
}

/** A link that sets a new password for the user. Takes the admin's login key, never the password itself. */
export async function createPasswordReset(
  id: string,
  loginKey: string
): Promise<{ kind: "ok"; token: string } | PasswordRefusal> {
  const res = await sendJson(`/api/users/${encodeURIComponent(id)}/password-reset`, { password: loginKey })
  if (!res?.ok) return refusalOf(res)
  try {
    return { kind: "ok", token: (await res.json()).token }
  } catch {
    return { kind: "failed" }
  }
}

export type ResetRefusal = { kind: "gone" } | { kind: "limited"; retryAfterSeconds: number } | { kind: "failed" }

const resetRefusalOf = (res: Response | null): ResetRefusal =>
  res?.status === 404 ? { kind: "gone" } : res?.status === 429 ? limited(res) : { kind: "failed" }

/** The email the reset link is for, which the login key needs. */
export async function readResetEmail(token: string): Promise<{ kind: "ok"; email: string } | ResetRefusal> {
  const res = await sendJson("/api/password-reset/email", { token })
  if (!res?.ok) return resetRefusalOf(res)
  try {
    return { kind: "ok", email: (await res.json()).email }
  } catch {
    return { kind: "failed" }
  }
}

/** Sets the new password and signs this browser in. Takes the login key, never the password itself. */
export async function resetPassword(token: string, loginKey: string): Promise<{ kind: "ok" } | ResetRefusal> {
  const res = await sendJson("/api/password-reset", { token, password: loginKey })
  return res?.ok ? { kind: "ok" } : resetRefusalOf(res)
}

/** Mails a reset link if an account uses the email; the answer is the same when none does. */
export async function requestReset(
  email: string
): Promise<{ kind: "ok" } | { kind: "limited"; retryAfterSeconds: number } | { kind: "failed" }> {
  const res = await sendJson("/api/password-reset/request", { email })
  if (res?.ok) return { kind: "ok" }
  return res?.status === 429 ? limited(res) : { kind: "failed" }
}

export async function rename(
  name: string
): Promise<{ kind: "ok" } | { kind: "limited"; retryAfterSeconds: number } | { kind: "failed" }> {
  const res = await sendJson("/api/me", { name }, "PATCH")
  if (res?.status === 401) throw new SignedOut()
  if (res?.ok) return { kind: "ok" }
  return res?.status === 429 ? limited(res) : { kind: "failed" }
}

export type LoginChange = { password: string; email: string; newPassword: string; wrappedKey: string | null }

export type LoginChangeResult = { kind: "ok" } | { kind: "emailTaken" } | PasswordRefusal

/**
 * Sets the email and the password with the seed wrapped again for both, and signs this browser in again. Takes login
 * keys, never the passwords themselves.
 */
export async function changeLogin(change: LoginChange): Promise<LoginChangeResult> {
  const res = await sendJson("/api/me/login", change)
  // Also when a reset ended the session while the password was checked.
  if (res?.status === 401) throw new SignedOut()
  if (res?.ok) return { kind: "ok" }
  return res?.status === 409 ? { kind: "emailTaken" } : refusalOf(res)
}
