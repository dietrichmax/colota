/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import {
  bodyOf,
  deleteGone,
  getJson,
  jsonInit,
  kindOf,
  type PasswordRefusal,
  resultOf,
  send,
  sendForDialog,
  sendJson,
  WRONG_PASSWORD
} from "./request.ts"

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
