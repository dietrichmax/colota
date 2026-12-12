/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export const SETTINGS_TABS = ["account", "devices", "users", "backups", "storage", "transfer", "trash"] as const

export type SettingsTab = (typeof SETTINGS_TABS)[number]

export type Page = "history" | "settings" | "addPhone" | "import"

/** A signed-in page and, in Settings, its section: null until one is picked. */
export type Route = { page: Page; tab: SettingsTab | null }

/** The page a fragment names; anything else opens the history. */
export function routeFrom(hash: string): Route {
  const settings = /^#settings(?:\/(.*))?$/.exec(hash)
  if (settings) return { page: "settings", tab: SETTINGS_TABS.find((tab) => tab === settings[1]) ?? null }
  if (hash === "#add-phone") return { page: "addPhone", tab: null }
  if (hash === "#import") return { page: "import", tab: null }
  return { page: "history", tab: null }
}

export function routeHash({ page, tab }: Route): string {
  if (page === "settings") return tab ? `#settings/${tab}` : "#settings"
  return { history: "#history", addPhone: "#add-phone", import: "#import" }[page]
}
