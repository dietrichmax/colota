/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Problem } from "../../../api/request.ts"

type Failure = {
  status: number | null
  retryAfterSeconds: number | null
  at: number
  request: string | null
  problem: Problem
  errorName: string | null
}

// For a status without problem details, since HTTP/2 responses carry no reason phrase.
const REASONS: Record<number, string> = {
  200: "OK",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  413: "Content Too Large",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout"
}

/** Names the status and the time, so the request can be found in the server log, or how long a limit lasts. */
export function failureText({ status, retryAfterSeconds, at, errorName }: Failure): string {
  const time = new Date(at).toLocaleTimeString(undefined, { timeStyle: "short" })
  if (status === null) return `The server couldn't be reached at ${time}. Check your connection and try again.`
  if (retryAfterSeconds !== null) {
    const minutes = Math.ceil(retryAfterSeconds / 60)
    const wait = minutes <= 1 ? "a minute" : `${minutes} minutes`
    return `This browser read your history too often. Try again in ${wait}.`
  }
  if (errorName !== null)
    return `The response at ${time} couldn't be read. Try again, and report it with the details if it keeps happening.`
  return `The server returned an error (${status}) at ${time}. Try again in a moment, or look at the server log if it keeps happening.`
}

/** The failure as plain text for a bug report; the error ID and the UTC time lead to the server's log line. */
export function failureReport({ status, at, request, problem, errorName }: Failure, version: string): string {
  const reason = status === null ? "" : (problem.title ?? REASONS[status] ?? "")
  const lines = [
    request && `Request: ${request}`,
    status === null ? "Status: no response (network error)" : `Status: ${status} ${reason}`.trim(),
    problem.detail && `Server response: ${problem.detail}`,
    errorName && `Error: ${errorName}`,
    problem.errorId && `Error ID: ${problem.errorId}`,
    `Time (UTC): ${new Date(at).toISOString().slice(0, 19).replace("T", " ")}`,
    `Server version: ${version}`
  ]
  return lines.filter(Boolean).join("\n")
}
