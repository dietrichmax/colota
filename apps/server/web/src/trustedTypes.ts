/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

type ScriptUrlRules = { createScriptURL(url: string): string }

declare global {
  interface Window {
    trustedTypes?: { createPolicy(name: string, rules: ScriptUrlRules): ScriptUrlRules }
  }
}

const policy = window.trustedTypes?.createPolicy("colota", {
  createScriptURL(url) {
    if (new URL(url).origin !== location.origin) throw new Error(`Refused a script from ${url}`)
    return url
  }
})

/** A script URL the page may load under Trusted Types: its own origin only. */
export function scriptUrl(url: URL): string {
  return policy ? policy.createScriptURL(url.href) : url.href
}
