/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export type Me = { name: string; email: string; role: "admin" | "user" }

export type LoginResult =
  { kind: "ok" } | { kind: "wrong" } | { kind: "limited"; retryAfterSeconds: number } | { kind: "failed" }

/** The signed-in user, or null without a session. */
export async function readMe(): Promise<Me | null> {
  const res = await fetch("/api/me")
  if (res.status === 401) return null
  if (!res.ok) throw new Error(`/api/me answered ${res.status}`)
  return res.json()
}

/** Takes the login key, never the password itself. */
export async function logIn(email: string, loginKey: string): Promise<LoginResult> {
  let res: Response
  try {
    res = await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: loginKey })
    })
  } catch {
    return { kind: "failed" }
  }
  if (res.ok) return { kind: "ok" }
  if (res.status === 401) return { kind: "wrong" }
  if (res.status === 429) return { kind: "limited", retryAfterSeconds: Number(res.headers.get("retry-after")) || 60 }
  return { kind: "failed" }
}

export async function logOut(): Promise<void> {
  const res = await fetch("/api/logout", { method: "POST" })
  // 401: the session had already ended.
  if (!res.ok && res.status !== 401) throw new Error(`/api/logout answered ${res.status}`)
}
