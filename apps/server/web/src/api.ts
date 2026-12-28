/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export type Me = { name: string; email: string; role: "admin" | "user"; version: string; sendsMail: boolean }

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

let sessionEnded = () => {}

/** `listener` runs when a request finds this browser's session ended, before its caller gets the response. */
export function onSessionEnd(listener: () => void) {
  sessionEnded = listener
}

/** Null when fetch rejected, so there was no response. */
const fetched = (url: string, init?: RequestInit): Promise<Response | null> => fetch(url, init).catch(() => null)

async function send(url: string, init?: RequestInit): Promise<Response | null> {
  const res = await fetched(url, init)
  // A 401 can also answer a request sent before the email or password changed, which replaced the session.
  if (res?.status === 401 && (await readMe(init?.signal).catch(() => undefined)) === null) sessionEnded()
  return res
}

const jsonInit = (body: object, method = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body)
})

const sendJson = (url: string, body: object, method?: string) => send(url, jsonInit(body, method))

/** For what a dialog waits for, since it can't be closed meanwhile. Uploads and starting a backup have no limit. */
const sendForDialog = (url: string, init?: RequestInit) => send(url, { ...init, signal: AbortSignal.timeout(30_000) })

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

/** The response when it was successful; throws a `RequestError` otherwise. */
async function accepted(request: string, res: Response | null): Promise<Response> {
  if (!res) throw new RequestError(request, { status: null })
  if (!res.ok) throw await refusal(request, res)
  return res
}

/** The JSON body of a response that `accepted` lets through, if it has the shape `valid` expects. */
async function bodyOf<T>(request: string, res: Response | null, valid: (body: T) => boolean): Promise<T> {
  const answer = await accepted(request, res)
  try {
    const body: T = await answer.json()
    if (!valid(body)) throw new TypeError("Unexpected response")
    return body
  } catch (error) {
    throw new RequestError(request, { status: answer.status, errorName: error instanceof Error ? error.name : "Error" })
  }
}

async function getJson<T>(url: string, valid: (body: T) => boolean): Promise<T> {
  return bodyOf(`GET ${url}`, await send(url), valid)
}

const isObject = (body: unknown) => typeof body === "object" && body !== null

/** Deletes what can end by itself: a 404 says it is gone already. */
async function deleteGone(path: string, id: string): Promise<void> {
  const res = await send(`${path}/${encodeURIComponent(id)}`, { method: "DELETE" })
  if (res?.status !== 404) await accepted(`DELETE ${path}/:id`, res)
}

type Limited = { kind: "limited"; retryAfterSeconds: number }

const limited = (res: Response): Limited => ({
  kind: "limited",
  retryAfterSeconds: Number(res.headers.get("retry-after")) || 60
})

/** What `kinds` calls the response's status, else a limit's wait or `failed`. */
function kindOf<K extends string = never>(
  res: Response | null,
  kinds?: Record<number, K>
): { kind: K } | Limited | { kind: "failed" } {
  const kind = res && kinds?.[res.status]
  if (kind) return { kind }
  return res?.status === 429 ? limited(res) : { kind: "failed" }
}

const resultOf = <K extends string = never>(res: Response | null, kinds?: Record<number, K>) =>
  res?.ok ? { kind: "ok" as const } : kindOf(res, kinds)

const WRONG_PASSWORD = { 403: "wrong" } as const

export type LoginResult = { kind: "ok" } | { kind: "wrong" } | Limited | { kind: "failed" }

/** The signed-in user, or null without a session. */
export async function readMe(signal?: AbortSignal | null): Promise<Me | null> {
  // Not `send`, which asks here on a 401.
  const res = await fetched("/api/me", { signal })
  return res?.status === 401 ? null : bodyOf<Me>("GET /api/me", res, isObject)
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
export type SetupRefusal = { kind: "wrongToken" } | { kind: "busy" } | Limited | { kind: "failed" }

const SETUP_REFUSALS = { 403: "wrongToken", 409: "busy" } as const

export type SetupResult = { kind: "ok" } | SetupRefusal

/** Takes the login key, never the password itself. */
export async function logIn(email: string, loginKey: string): Promise<LoginResult> {
  // Not `send`: here a 401 is a wrong password.
  return resultOf(await fetched("/api/login", jsonInit({ email, password: loginKey })), { 401: "wrong" })
}

export const readSetupStatus = () => getJson<SetupStatus>("/api/setup", isObject)

/** Creates the first account. Takes the login key, never the password itself. */
export async function setUp(account: {
  name: string
  email: string
  loginKey: string
  token?: string
}): Promise<SetupResult> {
  const { name, email, loginKey, token } = account
  const res = await sendJson("/api/setup", { name, email, password: loginKey, ...(token && { token }) })
  return resultOf(res, SETUP_REFUSALS)
}

type Invite = { id: string; expiresAt: string }

export type AcceptResult = { kind: "ok" } | { kind: "gone" } | { kind: "emailTaken" } | Limited | { kind: "failed" }

export const listInvites = () => getJson<Invite[]>("/api/invites", Array.isArray)

/** The token comes back only here, so the link can be shown once. */
export async function createInvite(): Promise<Invite & { token: string }> {
  const res = await send("/api/invites", { method: "POST" })
  return bodyOf<Invite & { token: string }>("POST /api/invites", res, isObject)
}

export const cancelInvite = (id: string) => deleteGone("/api/invites", id)

/** Creates an account from an invite. Takes the login key, never the password itself. */
export async function acceptInvite(account: {
  token: string
  name: string
  email: string
  loginKey: string
}): Promise<AcceptResult> {
  const { token, name, email, loginKey } = account
  const res = await sendJson("/api/invites/accept", { token, name, email, password: loginKey })
  return resultOf(res, { 404: "gone", 409: "emailTaken" })
}

export type WrappedKeyResult =
  | { kind: "ok"; account: string; wrappedKey: string }
  | { kind: "wrong" }
  | { kind: "none" }
  | Limited
  | { kind: "failed" }

/** The recovery key wrapped with the password. Takes the login key, never the password itself. */
export async function fetchWrappedKey(loginKey: string): Promise<WrappedKeyResult> {
  const res = await sendForDialog("/api/account/wrapped-key", jsonInit({ password: loginKey }))
  if (res?.ok) return { kind: "ok", ...(await res.json()) }
  return kindOf(res, { ...WRONG_PASSWORD, 404: "none" })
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
  const res = await sendForDialog("/api/account")
  return res?.status === 404 ? null : bodyOf<Account>("GET /api/account", res, isObject)
}

export type Usage = { id: string; used: number }

export type DiskSpace = { used: number; total: number }

/** Bytes as the upload limit counts them; `household` and `disks` only for admins, `backups` null when it is the server's disk or can't be read. */
export type Storage = {
  used: number
  days: number
  limit: number
  household: Usage[] | null
  disks: { server: DiskSpace | null; backups: DiskSpace | null } | null
}

export const readStorage = () => getJson<Storage>("/api/storage", isObject)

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

export type RestoreState = { name: string } & (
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
  server: { startedAt: string; memory: number; database: number }
}

export const readBackups = () => getJson<Backups>("/api/backups", (body) => Array.isArray(body?.files))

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
  return resultOf(
    await sendForDialog("/api/backups/schedule", jsonInit({ ...schedule, password: loginKey }, "PUT")),
    WRONG_PASSWORD
  )
}

/** Starts restoring a backup from the folder; takes the login key. */
export async function startRestore(
  name: string,
  loginKey: string
): Promise<{ kind: "ok" } | { kind: "gone" } | { kind: "running" } | PasswordRefusal> {
  const res = await sendForDialog("/api/backups/restore", jsonInit({ name, password: loginKey }))
  return kindOf(res, { 202: "ok", ...WRONG_PASSWORD, 404: "gone", 409: "running" })
}

/** The backups a server without a setup offers to restore, with how its last restore from the setup failed. */
export type SetupBackups = Pick<Backups, "dir" | "files" | "problem" | "restore">

export async function listSetupBackups(token: string): Promise<{ kind: "ok"; backups: SetupBackups } | SetupRefusal> {
  const res = await sendJson("/api/setup/backups", { ...(token && { token }) })
  if (res?.ok) return { kind: "ok", backups: await res.json() }
  return kindOf(res, SETUP_REFUSALS)
}

export async function startSetupRestore(
  name: string,
  token: string
): Promise<{ kind: "ok" } | { kind: "gone" } | SetupRefusal> {
  const res = await sendJson("/api/setup/restore", { name, ...(token && { token }) })
  return kindOf(res, { 202: "ok", ...SETUP_REFUSALS, 404: "gone" })
}

/** Keeps the sealed recovery key with this session, so the browser opens the history without the password. */
export async function storeKeptKey(keptKey: string): Promise<boolean> {
  const res = await sendForDialog("/api/session/kept-key", jsonInit({ keptKey }, "PUT"))
  return res?.ok ?? false
}

/** Null when this session keeps no key, or no longer: Lock and 7 days end it. */
export async function readKeptKey(): Promise<string | null> {
  const res = await send("/api/session/kept-key")
  if (res?.status === 404) return null
  const { keptKey } = await bodyOf<{ keptKey: string }>(
    "GET /api/session/kept-key",
    res,
    (body) => typeof body?.keptKey === "string"
  )
  return keptKey
}

export async function forgetKeptKey(): Promise<void> {
  const res = await sendForDialog("/api/session/kept-key", { method: "DELETE" })
  await accepted("DELETE /api/session/kept-key", res)
}

/** Opens this session's request for a phone to unlock it, replacing the one it had. */
export async function openUnlockRequest(): Promise<{ id: string }> {
  const res = await sendForDialog("/api/unlock-request", jsonInit({}))
  return bodyOf<{ id: string }>("POST /api/unlock-request", res, (body) => typeof body?.id === "string")
}

/** The phone's sealed answer, which the server hands over once; `gone` once the code expired or another replaced it. */
export type UnlockAnswer = { kind: "sealed"; sealed: string } | { kind: "waiting" } | { kind: "gone" }

export async function readUnlockAnswer(id: string): Promise<UnlockAnswer> {
  // A read left hanging would hold up every later one.
  const res = await send(`/api/unlock-request/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
  if (res?.status === 404) return { kind: "gone" }
  if (res?.status === 204) return { kind: "waiting" }
  const { sealed } = await bodyOf<{ sealed: string }>(
    "GET /api/unlock-request/:id",
    res,
    (body) => typeof body?.sealed === "string"
  )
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

export const listSessions = () => getJson<BrowserSession[]>("/api/sessions", Array.isArray)

/** Signs another browser out at once; its kept key goes with it. */
export const signOutSession = (id: string) => deleteGone("/api/sessions", id)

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
  const server = await getJson<ServerChecks>("/api/checks", isObject)
  return { server, sentAt, receivedAt: Date.now() }
}

/** Whether the server's mail settings work; `mailError` is the mail server's error code. */
export type MailCheck = { mail: "off" | "ok" | "failed"; mailError?: string }

/** Null when the check itself didn't run, so it tells nothing. */
export async function checkMail(): Promise<MailCheck | null> {
  const res = await send("/api/checks/mail")
  return res?.ok ? await res.json().catch(() => null) : null
}

export type UploadCheck = "ok" | "tooLarge" | "cutOff" | "limited" | "failed"

/** Sends `bytes` that the server drops, to see whether a reverse proxy lets an upload that large through. */
export async function checkUpload(bytes: number): Promise<UploadCheck> {
  const res = await send("/api/checks/upload", {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: new Uint8Array(bytes)
  })
  // A proxy that refuses a large body often closes the connection instead of answering 413.
  if (!res) return "cutOff"
  if (res.ok) return "ok"
  if (res.status === 413) return "tooLarge"
  if (res.status === 429) return "limited"
  return "failed"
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
    const url = `/api/days?from=${next}&to=${to}&blocks=${blocks}${summary ? "&summary=true" : ""}`
    const page: { days: StoredDay[]; next: number | null } = await bodyOf(
      "GET /api/days",
      await send(url, { signal }),
      (body) => Array.isArray(body?.days) && body.days.every((day) => Array.isArray(day?.inventory))
    )
    days.push(...page.days)
    next = page.next
  }
  return days
}

export async function logOut(): Promise<void> {
  const res = await send("/api/logout", { method: "POST" })
  // 401: the session had already ended.
  if (res?.status !== 401) await accepted("POST /api/logout", res)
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

export type PasswordRefusal = { kind: "wrong" } | Limited | { kind: "failed" }

export const listDevices = () => getJson<Device[]>("/api/devices", Array.isArray)

/**
 * A code a phone trades for its own token within 10 minutes, and when it ends by this browser's clock, which may be off
 * from the server's. Takes the login key, never the password itself.
 */
export async function createPairing(
  loginKey: string
): Promise<{ kind: "ok"; code: string; until: number } | PasswordRefusal> {
  const res = await sendJson("/api/pairings", { password: loginKey })
  if (!res?.ok) return kindOf(res, WRONG_PASSWORD)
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
  await send("/api/pairings", { method: "DELETE" })
}

/** Ends the device's access at once; its history stays. Takes the login key, never the password itself. */
export async function removeDevice(id: string, loginKey: string): Promise<{ kind: "ok" } | PasswordRefusal> {
  const res = await sendForDialog(`/api/devices/${encodeURIComponent(id)}`, jsonInit({ password: loginKey }, "DELETE"))
  // 404: removed meanwhile, from another tab or by a phone switch.
  return resultOf(res, { ...WRONG_PASSWORD, 404: "ok" })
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

export const readMap = () =>
  getJson<MapSource>("/api/map", (body) => typeof body?.map === "object" && Array.isArray(body.layers))

export type MapStoreResult = { kind: "ok" } | { kind: "refused"; message: string } | Limited | { kind: "failed" }

/** Admins only; an empty style brings maps.mxd.codes back. */
export const storeBasemap = (map: { style: string; dark: string; attribution: string }) =>
  storeMap("PUT", "/api/map", map)

/** Admins only; without an `id` the layer is a new one. */
export const storeMapLayer = (id: string | null, layer: Omit<MapLayer, "id">) =>
  id === null ? storeMap("POST", "/api/map/layers", layer) : storeMap("PUT", `/api/map/layers/${id}`, layer)

/** `refused` carries the server's reason. */
async function storeMap(method: "PUT" | "POST", url: string, body: object): Promise<MapStoreResult> {
  const res = await sendJson(url, body, method)
  if (res?.ok) return { kind: "ok" }
  if (res?.status === 400 || res?.status === 404) {
    const { problem } = await refusal(`${method} /api/map`, res)
    if (problem.detail) return { kind: "refused", message: problem.detail }
  }
  return kindOf<never>(res)
}

export async function deleteMapLayer(id: string): Promise<void> {
  await accepted("DELETE /api/map/layers/:id", await sendForDialog(`/api/map/layers/${id}`, { method: "DELETE" }))
}

/** False when it didn't reach the server or was refused, 404 for a phone removed meanwhile included. */
export async function setMailWhenSilent(id: string, on: boolean): Promise<boolean> {
  const res = await sendJson(`/api/devices/${encodeURIComponent(id)}`, { mailWhenSilent: on }, "PATCH")
  return res?.ok ?? false
}

/** A running live link of the user's, with the name of the phone that sends its points. */
export type LiveLinkRow = { id: string; device: string; createdAt: string; endsAt: string }

export const listLiveLinks = () => getJson<LiveLinkRow[]>("/api/live-links", Array.isArray)

/** Ends a link at once; the server deletes its points with it. */
export const endLiveLink = (id: string) => deleteGone("/api/live-links", id)

type LiveBlocks = { endsAt: string; blocks: { number: number; block: string }[]; more: boolean }

/** The blocks a live link holds after `after`, or null once it ended, also for a link that never existed. */
export async function readLiveBlocks(id: string, after: number, signal?: AbortSignal): Promise<LiveBlocks | null> {
  const res = await send(`/api/live/${encodeURIComponent(id)}?after=${after}`, { signal })
  if (res?.status === 404) return null
  return bodyOf<LiveBlocks>(
    "GET /api/live/:id",
    res,
    (body) => typeof body?.endsAt === "string" && Array.isArray(body.blocks) && typeof body.more === "boolean"
  )
}

/** An entry as the server keeps it; `history/trash.ts` opens it. */
export type StoredTrash = { id: string; sealed: string; trashedAt: string; purgeAt: string }

export const readTrash = () => getJson<StoredTrash[]>("/api/trash", Array.isArray)

/** The new entry, or null when it didn't work. */
export async function moveToTrash(id: string, sealed: string): Promise<StoredTrash | null> {
  const res = await sendForDialog("/api/trash", jsonInit({ id, sealed }))
  return res?.ok ? ((await res.json().catch(() => null)) as StoredTrash | null) : null
}

/** Also true when the entry went already, as from another tab; false once its points are being deleted for good. */
export async function restoreTrash(id: string): Promise<boolean> {
  const res = await send(`/api/trash/${encodeURIComponent(id)}`, { method: "DELETE" })
  return res !== null && (res.ok || res.status === 404)
}

/** A list the browser seals and replaces whole (FORMATS.md), and the field the server carries it in. */
export type ListAddress = { path: "places" | "trip-edits"; field: "places" | "edits" }

/** A sealed list and how many writes it has seen: 0 and null before the first. */
export type StoredList = { version: number; sealed: string | null }

export async function readList({ path, field }: ListAddress): Promise<StoredList> {
  const body = await bodyOf<Record<string, unknown>>(
    `GET /api/${path}`,
    await sendForDialog(`/api/${path}`),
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
  const res = await sendForDialog(`/api/${path}`, jsonInit({ version, [field]: sealed }, "PUT"))
  if (res?.status === 409) return "changed"
  const { version: stored } = await bodyOf<{ version: number }>(`PUT /api/${path}`, res, (body) =>
    Number.isSafeInteger(body?.version)
  )
  return stored
}

/** Takes the login key, never the password itself. */
export async function emptyTrash(loginKey: string): Promise<{ kind: "ok" } | PasswordRefusal> {
  return resultOf(await sendForDialog("/api/trash/empty", jsonInit({ password: loginKey })), WRONG_PASSWORD)
}

/**
 * A new import for this browser: its blocks carry the returned ID as their device, and only its token uploads them, so
 * keep it in memory. Takes the login key.
 */
export async function createImport(
  loginKey: string
): Promise<{ kind: "ok"; id: string; token: string } | PasswordRefusal> {
  const res = await sendJson("/api/imports", { password: loginKey })
  if (!res?.ok) return kindOf(res, WRONG_PASSWORD)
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
  const res = await sendJson("/api/imports/batches", { token, blocks })
  const body = await bodyOf<{ blocks: { result: UploadResult }[] }>(
    "POST /api/imports/batches",
    res,
    (body) => Array.isArray(body?.blocks) && body.blocks.length === blocks.length
  )
  return body.blocks.map((block) => block.result)
}

export type User = { id: string; name: string; email: string; role: "admin" | "user" }

export const listUsers = () => getJson<User[]>("/api/users", Array.isArray)

/** A link that sets a new password for the user. Takes the admin's login key, never the password itself. */
export async function createPasswordReset(
  id: string,
  loginKey: string
): Promise<{ kind: "ok"; token: string } | PasswordRefusal> {
  const res = await sendForDialog(
    `/api/users/${encodeURIComponent(id)}/password-reset`,
    jsonInit({ password: loginKey })
  )
  if (!res?.ok) return kindOf(res, WRONG_PASSWORD)
  try {
    return { kind: "ok", token: (await res.json()).token }
  } catch {
    return { kind: "failed" }
  }
}

export type ResetRefusal = { kind: "gone" } | Limited | { kind: "failed" }

/** The email the reset link is for, which the login key needs. */
export async function readResetEmail(token: string): Promise<{ kind: "ok"; email: string } | ResetRefusal> {
  const res = await sendJson("/api/password-reset/email", { token })
  if (!res?.ok) return kindOf(res, { 404: "gone" })
  try {
    return { kind: "ok", email: (await res.json()).email }
  } catch {
    return { kind: "failed" }
  }
}

/** Sets the new password and signs this browser in. Takes the login key, never the password itself. */
export async function resetPassword(token: string, loginKey: string): Promise<{ kind: "ok" } | ResetRefusal> {
  return resultOf(await sendJson("/api/password-reset", { token, password: loginKey }), { 404: "gone" })
}

/** Mails a reset link if an account uses the email; the answer is the same when none does. */
export async function requestReset(email: string): Promise<{ kind: "ok" } | Limited | { kind: "failed" }> {
  return resultOf(await sendJson("/api/password-reset/request", { email }))
}

export async function rename(name: string): Promise<{ kind: "ok" } | Limited | { kind: "failed" }> {
  return resultOf(await sendForDialog("/api/me", jsonInit({ name }, "PATCH")))
}

export type LoginChange = { password: string; email: string; newPassword: string; wrappedKey: string | null }

/** `unanswered`: the server may have made the change all the same. */
export type LoginChangeResult = { kind: "ok" } | { kind: "emailTaken" } | { kind: "unanswered" } | PasswordRefusal

/**
 * Sets the email and the password with the seed wrapped again for both, and signs this browser in again. Takes login
 * keys, never the passwords themselves.
 */
export async function changeLogin(change: LoginChange): Promise<LoginChangeResult> {
  const res = await sendForDialog("/api/me/login", jsonInit(change))
  return res ? resultOf(res, { ...WRONG_PASSWORD, 409: "emailTaken" }) : { kind: "unanswered" }
}
