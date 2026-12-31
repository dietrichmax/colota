/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { dateOf, dayNumber, endOfMonth } from "../history/range.ts"
import {
  bodyOf,
  getJson,
  isObject,
  jsonInit,
  kindOf,
  type PasswordRefusal,
  resultOf,
  send,
  sendForDialog,
  sendJson,
  WRONG_PASSWORD
} from "./request.ts"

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

/** The days with points in the month that starts on `month`, by the server's UTC days. */
export async function readPointDays(month: string): Promise<Set<string>> {
  const days = await readDays(dayNumber(month), dayNumber(endOfMonth(month)), undefined, { blocks: false })
  return new Set(days.map(({ day }) => dateOf(day)))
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

/** Takes the login key, never the password itself. */
export async function emptyTrash(loginKey: string): Promise<{ kind: "ok" } | PasswordRefusal> {
  return resultOf(await sendForDialog("/api/trash/empty", jsonInit({ password: loginKey })), WRONG_PASSWORD)
}

/** A list the browser seals and replaces whole (FORMATS.md), and the field the server carries it in. */
export type ListAddress = {
  path: "places" | "trip-edits" | "photos" | "photo-choices"
  field: "places" | "edits" | "photos" | "choices"
}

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
