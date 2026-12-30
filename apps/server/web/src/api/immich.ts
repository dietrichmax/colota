/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import {
  accepted,
  bodyOf,
  getJson,
  isObject,
  jsonInit,
  kindOf,
  type Limited,
  refusal,
  resultOf,
  send,
  sendForDialog,
  sendJson
} from "./request.ts"

/** The Immich an admin connected. Only admins get `address`, the one the server uses. */
export type Immich = { address?: string; openAddress: string | null; connection: string }

/** A user's API key and the server's `connection` when the browser read the key. The server refuses an older one. */
export type ImmichKey = { key: string; connection: string }

/** `takenAt` is the camera's local time read as UTC seconds, as many store no time zone. */
export type Photo = { id: string; takenAt: number; latitude?: number; longitude?: number; camera: boolean }

export type ImmichAccount = { email: string | null; permissions: string[] }

export const readImmich = async () =>
  (await getJson<{ immich: Immich | null }>("/api/immich", (body) => typeof body?.immich === "object")).immich

export type ImmichStoreResult = { kind: "ok" } | { kind: "refused"; message: string } | Limited | { kind: "failed" }

/** Admins only. `refused` carries the server's reason. */
export async function storeImmich(immich: { address: string; openAddress: string }): Promise<ImmichStoreResult> {
  const res = await sendForDialog("/api/immich", jsonInit(immich, "PUT"))
  if (res?.status === 400) {
    const { problem } = await refusal("PUT /api/immich", res)
    if (problem.detail) return { kind: "refused", message: problem.detail }
  }
  return resultOf<never>(res)
}

export async function removeImmich(): Promise<void> {
  await accepted("DELETE /api/immich", await sendForDialog("/api/immich", { method: "DELETE" }))
}

export type ImmichAccountResult =
  { kind: "ok"; account: ImmichAccount } | { kind: "refused" } | Limited | { kind: "failed" }

/** The key's user and permissions, or `refused` when Immich doesn't accept the key. */
export async function readImmichAccount({ key, connection }: ImmichKey): Promise<ImmichAccountResult> {
  const res = await sendForDialog("/api/immich/account", jsonInit({ key, connection }))
  if (!res?.ok) return kindOf(res, { 400: "refused", 403: "refused" })
  const valid = (body: ImmichAccount) => isObject(body) && Array.isArray(body.permissions)
  return { kind: "ok", account: await bodyOf("POST /api/immich/account", res, valid) }
}

/** The user's photos of a month, such as `2026-12`, and of the day before and after it, sorted by time. */
export const readPhotos = async ({ key, connection }: ImmichKey, month: string) =>
  bodyOf<Photo[]>(
    "POST /api/immich/photos",
    await sendJson("/api/immich/photos", { key, connection, month }),
    Array.isArray
  )

/** Immich's smaller copy of a photo. */
export async function readPhoto(
  { key, connection }: ImmichKey,
  id: string,
  size: "thumbnail" | "preview",
  signal: AbortSignal
): Promise<Blob> {
  const res = await send(`/api/immich/photos/${encodeURIComponent(id)}`, {
    ...jsonInit({ key, connection, size }),
    signal
  })
  return (await accepted("POST /api/immich/photos/:id", res)).blob()
}
