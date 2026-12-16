/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { NamedPlace } from "../../../../../packages/shared/src/places.ts"

export type SortKey = "name" | "visits" | "radius" | "added"

export type Sort = { key: SortKey; direction: "ascending" | "descending" }

export const BY_NAME: Sort = { key: "name", direction: "ascending" }

/** A place and its visits over the whole history, null while they are counted. */
export type PlaceRow = { place: NamedPlace; visits: number | null }

const names = new Intl.Collator(undefined, { sensitivity: "base", numeric: true })

// Café matches cafe, as a search box in any app does.
const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase()

/** The column clicked again turns around; another starts with A to Z for names and the most first for numbers. */
export const nextSort = (sort: Sort, key: SortKey): Sort =>
  sort.key === key
    ? { key, direction: sort.direction === "ascending" ? "descending" : "ascending" }
    : { key, direction: key === "name" ? "ascending" : "descending" }

/** Keep the map in source order so sorting the table doesn't reset its camera. */
export function matchingPlaces(places: NamedPlace[], query: string): NamedPlace[] {
  const wanted = folded(query.trim())
  return wanted ? places.filter((place) => folded(place.name).includes(wanted)) : places
}

/** Places in the order of `sort`, ties by name. */
export function placeRows(
  places: readonly NamedPlace[],
  visits: ReadonlyMap<string, unknown[]> | null,
  sort: Sort
): PlaceRow[] {
  const value = (row: PlaceRow) =>
    sort.key === "visits" ? (row.visits ?? 0) : sort.key === "radius" ? row.place.radius : row.place.added
  const order = (a: PlaceRow, b: PlaceRow) =>
    (sort.key === "name" ? 0 : value(a) - value(b)) || names.compare(a.place.name, b.place.name)
  return places
    .map((place) => ({ place, visits: visits ? (visits.get(place.id)?.length ?? 0) : null }))
    .sort((a, b) => (sort.direction === "ascending" ? order(a, b) : order(b, a)))
}
