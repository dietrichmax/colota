/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"
import type { Visit } from "./visits.ts"

export type PlaceSort = "visits" | "recent" | "name"

/** A place and its visits over the whole history, newest first, null while they are counted. */
export type PlaceRow = { place: NamedPlace; visits: readonly Visit[] | null }

const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true })

// Café matches cafe, as a search box in any app does.
const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase()

/** The places whose name holds `query`, in the order they came. */
export function findPlaces(places: readonly NamedPlace[], query: string): NamedPlace[] {
  const wanted = folded(query.trim())
  return places.filter((place) => folded(place.name).includes(wanted))
}

/** The places with the most visits or the latest one first, ties and places still being counted by name. */
export function placeRows(
  places: readonly NamedPlace[],
  visits: ReadonlyMap<string, readonly Visit[]> | null,
  sort: PlaceSort
): PlaceRow[] {
  const rank = ({ visits }: PlaceRow) =>
    !visits || sort === "name" ? 0 : sort === "visits" ? visits.length : (visits[0]?.start ?? 0)
  return places
    .map((place) => ({ place, visits: visits ? (visits.get(place.id) ?? []) : null }))
    .sort((a, b) => rank(b) - rank(a) || names.compare(a.place.name, b.place.name))
}
