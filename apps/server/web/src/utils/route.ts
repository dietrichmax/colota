/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { isPlaceId } from "../../../../../packages/shared/src/places.ts"
import { dateOf, dayNumber } from "../history/range.ts"

export const SETTINGS_TABS = [
  "account",
  "phones",
  "live-links",
  "photos",
  "storage",
  "transfer",
  "trash",
  "users",
  "map",
  "immich",
  "backups",
  "updates"
] as const

export type SettingsTab = (typeof SETTINGS_TABS)[number]

export type Page = "history" | "places" | "settings" | "addPhone" | "import" | "hiddenPhotos" | "trip"

/**
 * A signed-in page, in Settings its section (null until one is picked), in Places the place opened and whether all its
 * photos show, and for a trip the local date the day view shows and the trip's first point in Unix seconds.
 */
export type Route = {
  page: Page
  tab: SettingsTab | null
  placeId?: string
  photos?: true
  date?: string
  start?: number
}

const isDate = (date: string) => dateOf(dayNumber(date) || 0) === date

/** The page a fragment names; anything else opens the history. */
export function routeFrom(hash: string): Route {
  const settings = /^#settings(?:\/(.*))?$/.exec(hash)
  if (settings) return { page: "settings", tab: SETTINGS_TABS.find((tab) => tab === settings[1]) ?? null }
  const places = /^#places(?:\/(.*?)(\/photos)?)?$/.exec(hash)
  if (places) {
    if (!isPlaceId(places[1])) return { page: "places", tab: null }
    return { page: "places", tab: null, placeId: places[1], ...(places[2] && { photos: true }) }
  }
  const trip = /^#trip\/(\d{4}-\d{2}-\d{2})\/([1-9]\d{0,9})$/.exec(hash)
  if (trip && isDate(trip[1])) return { page: "trip", tab: null, date: trip[1], start: Number(trip[2]) }
  if (hash === "#add-phone") return { page: "addPhone", tab: null }
  if (hash === "#import") return { page: "import", tab: null }
  if (hash === "#hidden-photos") return { page: "hiddenPhotos", tab: null }
  return { page: "history", tab: null }
}

/** Where a place's page goes back to: History when it was opened from there, else the list of places. */
export const placeBackOf = (back: unknown): Route =>
  typeof back === "string" && routeFrom(back).page === "history"
    ? { page: "history", tab: null }
    : { page: "places", tab: null }

export function routeHash({ page, tab, placeId, photos, date, start }: Route): string {
  if (page === "settings") return tab ? `#settings/${tab}` : "#settings"
  if (page === "places") return placeId ? `#places/${placeId}${photos ? "/photos" : ""}` : "#places"
  if (page === "trip") return `#trip/${date}/${start}`
  return { history: "#history", addPhone: "#add-phone", import: "#import", hiddenPhotos: "#hidden-photos" }[page]
}

/** A click on a link that asks for another tab or window, which the browser opens by itself. */
export const opensElsewhere = ({ ctrlKey, metaKey, shiftKey }: Pick<MouseEvent, "ctrlKey" | "metaKey" | "shiftKey">) =>
  ctrlKey || metaKey || shiftKey
