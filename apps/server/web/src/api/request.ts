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
export const fetched = (url: string, init?: RequestInit): Promise<Response | null> => fetch(url, init).catch(() => null)

export async function send(url: string, init?: RequestInit): Promise<Response | null> {
  const res = await fetched(url, init)
  // A 401 can also answer a request sent before the email or password changed, which replaced the session.
  if (res?.status === 401 && (await readMe(init?.signal).catch(() => undefined)) === null) sessionEnded()
  return res
}

export const jsonInit = (body: object, method = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body)
})

export const sendJson = (url: string, body: object, method?: string) => send(url, jsonInit(body, method))

/** For what a dialog waits for, since it can't be closed meanwhile. Uploads and starting a backup have no limit. */
export const sendForDialog = (url: string, init?: RequestInit) =>
  send(url, { ...init, signal: AbortSignal.timeout(30_000) })

/** The problem details of an error response, if the server sent them and not a proxy's page. */
export async function refusal(request: string, res: Response): Promise<RequestError> {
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
export async function accepted(request: string, res: Response | null): Promise<Response> {
  if (!res) throw new RequestError(request, { status: null })
  if (!res.ok) throw await refusal(request, res)
  return res
}

/** The JSON body of a response that `accepted` lets through, if it has the shape `valid` expects. */
export async function bodyOf<T>(request: string, res: Response | null, valid: (body: T) => boolean): Promise<T> {
  const answer = await accepted(request, res)
  try {
    const body: T = await answer.json()
    if (!valid(body)) throw new TypeError("Unexpected response")
    return body
  } catch (error) {
    throw new RequestError(request, { status: answer.status, errorName: error instanceof Error ? error.name : "Error" })
  }
}

export async function getJson<T>(url: string, valid: (body: T) => boolean): Promise<T> {
  return bodyOf(`GET ${url}`, await send(url), valid)
}

export const isObject = (body: unknown) => typeof body === "object" && body !== null

/** Deletes what can end by itself: a 404 says it is gone already. */
export async function deleteGone(path: string, id: string): Promise<void> {
  const res = await sendForDialog(`${path}/${encodeURIComponent(id)}`, { method: "DELETE" })
  if (res?.status !== 404) await accepted(`DELETE ${path}/:id`, res)
}

export type Limited = { kind: "limited"; retryAfterSeconds: number }

export type Refused = Limited | { kind: "failed" }

const limited = (res: Response): Limited => ({
  kind: "limited",
  retryAfterSeconds: Number(res.headers.get("retry-after")) || 60
})

/** The limit an error is about, null for any other error. */
export const limitOf = (error: unknown): Limited | null =>
  error instanceof RequestError && error.retryAfterSeconds !== null
    ? { kind: "limited", retryAfterSeconds: error.retryAfterSeconds }
    : null

/** What `kinds` calls the response's status, else a limit's wait or `failed`. */
export function kindOf<K extends string = never>(
  res: Response | null,
  kinds?: Record<number, K>
): { kind: K } | Limited | { kind: "failed" } {
  const kind = res && kinds?.[res.status]
  if (kind) return { kind }
  return res?.status === 429 ? limited(res) : { kind: "failed" }
}

export const resultOf = <K extends string = never>(res: Response | null, kinds?: Record<number, K>) =>
  res?.ok ? { kind: "ok" as const } : kindOf(res, kinds)

export const WRONG_PASSWORD = { 403: "wrong" } as const

export type PasswordRefusal = { kind: "wrong" } | Refused

/** The signed-in user, or null without a session. */
export async function readMe(signal?: AbortSignal | null): Promise<Me | null> {
  // Not `send`, which asks here on a 401.
  const res = await fetched("/api/me", { signal })
  return res?.status === 401 ? null : bodyOf<Me>("GET /api/me", res, isObject)
}
