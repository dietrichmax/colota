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

export type Invite = { id: string; expiresAt: string }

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
  const res = await postJson("/api/invites/accept", { token, name, email, password: loginKey })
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

/** The recovery key wrapped with the password. Takes the login key, never the password itself. */
export async function fetchWrappedKey(loginKey: string): Promise<WrappedKeyResult> {
  const res = await postJson("/api/account/wrapped-key", { password: loginKey })
  if (!res) return { kind: "failed" }
  if (res.ok) return { kind: "ok", ...(await res.json()) }
  if (res.status === 403) return { kind: "wrong" }
  if (res.status === 404) return { kind: "none" }
  if (res.status === 429) return limited(res)
  return { kind: "failed" }
}

export type Account = { account: string; cards: string[]; firstDay: number | null; lastDay: number | null }

/** Null while the account has no keys, before the phone set it up. */
export async function readAccount(): Promise<Account | null> {
  const res = await fetch("/api/account")
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`/api/account answered ${res.status}`)
  return res.json()
}

export type StoredDay = { day: number; inventory: { block?: string }[]; keyCopies: string[] }

/** Every page of the UTC days from `from` to `to`, with their blocks. */
export async function readDays(from: number, to: number, signal?: AbortSignal): Promise<StoredDay[]> {
  const days: StoredDay[] = []
  for (let next: number | null = from; next !== null;) {
    const res = await fetch(`/api/days?from=${next}&to=${to}&blocks=true`, { signal })
    if (!res.ok) throw new Error(`/api/days answered ${res.status}`)
    const page: { days: StoredDay[]; next: number | null } = await res.json()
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
