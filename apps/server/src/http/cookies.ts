/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FastifyReply, FastifyRequest } from "fastify"
import { createHash } from "node:crypto"
import { BROWSER_DAYS, type Login, SESSION_DAYS } from "../accounts/accounts.ts"

export const SESSION_COOKIE = "__Host-session"

// Don't trim: other apps on the domain can set "\xa0__Host-session", and trimming removes the \xa0.
export function readCookie({ headers }: FastifyRequest, name: string): string | undefined {
  return headers.cookie?.match(new RegExp(`(?:^|; ?)${name}=([^;]*)`))?.[1]
}

export function setCookie(reply: FastifyReply, name: string, value: string, days: number) {
  const maxAge = days * 24 * 60 * 60
  reply.header("set-cookie", `${name}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Lax`)
}

// One for each account, so people who share a browser don't replace each other's cookie.
export const browserCookie = (email: string) =>
  `__Host-browser-${createHash("sha256").update(email.toLowerCase()).digest("hex").slice(0, 16)}`

export function setLoginCookies(reply: FastifyReply, email: string, { session, browser }: Login) {
  setCookie(reply, SESSION_COOKIE, session, SESSION_DAYS)
  setCookie(reply, browserCookie(email), browser, BROWSER_DAYS)
}
