/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** Sent with every file of the web UI; `connect` names what it may fetch from beside its own origin. */
export function webHeaders(connect: string[]) {
  return {
    "content-security-policy":
      `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; font-src 'self'; connect-src ${["'self'", ...connect].join(" ")}; ` +
      "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "content-security-policy-report-only": "require-trusted-types-for 'script'; trusted-types colota",
    "cross-origin-opener-policy": "same-origin",
    "permissions-policy":
      "camera=(), clipboard-read=(), display-capture=(), geolocation=(), hid=(), microphone=(), midi=(), payment=(), serial=(), usb=()",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff"
  }
}
