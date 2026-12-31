/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import {
  bodyOf,
  deleteGone,
  getJson,
  isObject,
  jsonInit,
  kindOf,
  type Limited,
  type PasswordRefusal,
  resultOf,
  send,
  sendForDialog,
  sendJson,
  WRONG_PASSWORD
} from "./request.ts"

export type User = { id: string; name: string; email: string; role: "admin" | "user" }

export const listUsers = () => getJson<User[]>("/api/users", Array.isArray)

type Invite = { id: string; expiresAt: string }

export type LinkRefusal = { kind: "gone" } | Limited | { kind: "failed" }

export type AcceptResult = { kind: "ok" } | { kind: "emailTaken" } | LinkRefusal

export const listInvites = () => getJson<Invite[]>("/api/invites", Array.isArray)

/** The token comes back only here, so the link can be shown once. */
export async function createInvite(): Promise<Invite & { token: string }> {
  const res = await send("/api/invites", { method: "POST" })
  return bodyOf<Invite & { token: string }>("POST /api/invites", res, isObject)
}

export const cancelInvite = (id: string) => deleteGone("/api/invites", id)

export async function checkInvite(token: string): Promise<{ kind: "ok" } | LinkRefusal> {
  return resultOf(await sendJson("/api/invites/check", { token }), { 404: "gone" })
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
  return resultOf(res, { 404: "gone", 409: "emailTaken" })
}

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

/** The email the reset link is for, which the login key needs. */
export async function readResetEmail(token: string): Promise<{ kind: "ok"; email: string } | LinkRefusal> {
  const res = await sendJson("/api/password-reset/email", { token })
  if (!res?.ok) return kindOf(res, { 404: "gone" })
  try {
    return { kind: "ok", email: (await res.json()).email }
  } catch {
    return { kind: "failed" }
  }
}

/** Sets the new password and signs this browser in. Takes the login key, never the password itself. */
export async function resetPassword(token: string, loginKey: string): Promise<{ kind: "ok" } | LinkRefusal> {
  return resultOf(await sendJson("/api/password-reset", { token, password: loginKey }), { 404: "gone" })
}

/** Mails a reset link if an account uses the email; the answer is the same when none does. */
export async function requestReset(email: string): Promise<{ kind: "ok" } | Limited | { kind: "failed" }> {
  return resultOf(await sendJson("/api/password-reset/request", { email }))
}
