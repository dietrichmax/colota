/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import {
  accepted,
  bodyOf,
  deleteGone,
  fetched,
  getJson,
  isObject,
  jsonInit,
  kindOf,
  type Limited,
  type PasswordRefusal,
  resultOf,
  send,
  sendForDialog,
  WRONG_PASSWORD
} from "./request.ts"

export type LoginResult = { kind: "ok" } | { kind: "wrong" } | Limited | { kind: "failed" }

/** Takes the login key, never the password itself. */
export async function logIn(email: string, loginKey: string): Promise<LoginResult> {
  // Not `send`: here a 401 is a wrong password.
  return resultOf(await fetched("/api/login", jsonInit({ email, password: loginKey })), { 401: "wrong" })
}

export async function logOut(): Promise<void> {
  const res = await send("/api/logout", { method: "POST" })
  // 401: the session had already ended.
  if (res?.status !== 401) await accepted("POST /api/logout", res)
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
