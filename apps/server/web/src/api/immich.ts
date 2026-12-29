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
  sendForDialog
} from "./request.ts"

/** Where admins connected Immich; `address`, which the server calls, comes only to admins. */
export type Immich = { address?: string; openAddress: string | null }

/** `takenAt` is the camera's local clock read as UTC seconds, since many name no time zone. */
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

const withKey = (key: string): RequestInit => ({ headers: { "x-immich-key": key } })

export type ImmichAccountResult =
  { kind: "ok"; account: ImmichAccount } | { kind: "refused" } | Limited | { kind: "failed" }

/** Whose the key is and what it may do, or `refused` when Immich doesn't know it. */
export async function readImmichAccount(key: string): Promise<ImmichAccountResult> {
  const res = await sendForDialog("/api/immich/account", withKey(key))
  if (!res?.ok) return kindOf(res, { 400: "refused", 403: "refused" })
  const valid = (body: ImmichAccount) => isObject(body) && Array.isArray(body.permissions)
  return { kind: "ok", account: await bodyOf("GET /api/immich/account", res, valid) }
}

/** The user's photos of a month, such as `2026-12`, and of the day before and after it, by time. */
export const readPhotos = async (key: string, month: string) =>
  bodyOf<Photo[]>(
    "GET /api/immich/photos",
    await send(`/api/immich/photos?month=${month}`, withKey(key)),
    Array.isArray
  )

/** Immich's smaller copy of a photo. */
export async function readPhoto(
  key: string,
  id: string,
  size: "thumbnail" | "preview",
  signal: AbortSignal
): Promise<Blob> {
  const res = await send(`/api/immich/photos/${id}?size=${size}`, { ...withKey(key), signal })
  return (await accepted("GET /api/immich/photos/:id", res)).blob()
}
