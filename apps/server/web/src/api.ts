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

export type SetupStatus = { needed: boolean; needsToken: boolean; version?: string }

export type SetupResult =
  | { kind: "ok" }
  | { kind: "wrongToken" }
  | { kind: "alreadySetUp" }
  | { kind: "limited"; retryAfterSeconds: number }
  | { kind: "failed" }

async function postJson(url: string, body: object): Promise<Response | null> {
  try {
    return await fetch(url, {
      method: "POST",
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
  const res = await postJson("/api/login", { email, password: loginKey })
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
  const res = await postJson("/api/setup", { name, email, password: loginKey, ...(token && { token }) })
  if (!res) return { kind: "failed" }
  if (res.ok) return { kind: "ok" }
  if (res.status === 403) return { kind: "wrongToken" }
  if (res.status === 409) return { kind: "alreadySetUp" }
  if (res.status === 429) return limited(res)
  return { kind: "failed" }
}

export async function logOut(): Promise<void> {
  const res = await fetch("/api/logout", { method: "POST" })
  // 401: the session had already ended.
  if (!res.ok && res.status !== 401) throw new Error(`/api/logout answered ${res.status}`)
}
