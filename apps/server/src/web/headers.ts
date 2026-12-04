/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** Sent with every file of the web UI. */
export const WEB_HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://maps.mxd.codes; " +
    "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "content-security-policy-report-only": "require-trusted-types-for 'script'; trusted-types colota",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff"
}
