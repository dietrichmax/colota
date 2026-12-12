/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { isPlaceId } from "../../../../../packages/shared/src/places.ts"

export const SETTINGS_TABS = ["account", "devices", "users", "backups", "storage", "transfer", "trash"] as const

export type SettingsTab = (typeof SETTINGS_TABS)[number]

export type Page = "history" | "places" | "settings" | "addPhone" | "import"

/** A signed-in page, in Settings its section (null until one is picked) and in Places the place opened. */
export type Route = { page: Page; tab: SettingsTab | null; placeId?: string }

/** The page a fragment names; anything else opens the history. */
export function routeFrom(hash: string): Route {
  const settings = /^#settings(?:\/(.*))?$/.exec(hash)
  if (settings) return { page: "settings", tab: SETTINGS_TABS.find((tab) => tab === settings[1]) ?? null }
  const places = /^#places(?:\/(.*))?$/.exec(hash)
  if (places)
    return isPlaceId(places[1]) ? { page: "places", tab: null, placeId: places[1] } : { page: "places", tab: null }
  if (hash === "#add-phone") return { page: "addPhone", tab: null }
  if (hash === "#import") return { page: "import", tab: null }
  return { page: "history", tab: null }
}

export function routeHash({ page, tab, placeId }: Route): string {
  if (page === "settings") return tab ? `#settings/${tab}` : "#settings"
  if (page === "places") return placeId ? `#places/${placeId}` : "#places"
  return { history: "#history", addPhone: "#add-phone", import: "#import" }[page]
}
