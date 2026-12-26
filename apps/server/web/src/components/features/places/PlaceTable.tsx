/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { PlaceRow, Sort, SortKey } from "../../../places/placeRows.ts"
import { routeHash } from "../../../utils/route.ts"
import { AscendingIcon, ChevronRightIcon, DescendingIcon, SortIcon } from "../../ui/icons.tsx"
import { addedText } from "./placeText.ts"
import "./PlaceTable.css"

type Props = {
  rows: PlaceRow[]
  sort: Sort
  today: string
  onSort: (key: SortKey) => void
  onOpen: (placeId: string) => void
  /** The place whose pin the pointer is on; a row under the pointer or with the focus marks its own. */
  marked: string | null
  onMark: (placeId: string | null) => void
}

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "name", label: "Place" },
  { key: "visits", label: "Visits" },
  { key: "radius", label: "Radius" },
  { key: "added", label: "Added" }
]

/** The places sorted by the column clicked; a row opens its place. */
export function PlaceTable({ rows, sort, today, onSort, onOpen, marked, onMark }: Props) {
  return (
    <div className="place-table" role="table" aria-label="Places, sortable by column">
      <div className="place-table-head" role="row">
        {COLUMNS.map(({ key, label }) => (
          <span
            key={key}
            className={`place-table-${key}`}
            role="columnheader"
            aria-sort={sort.key === key ? sort.direction : "none"}
          >
            <button type="button" onClick={() => onSort(key)}>
              {label}
              {sort.key !== key ? (
                <SortIcon />
              ) : sort.direction === "ascending" ? (
                <AscendingIcon />
              ) : (
                <DescendingIcon />
              )}
            </button>
          </span>
        ))}
        <span className="place-table-go" aria-hidden="true" />
      </div>
      {rows.map(({ place, visits }) => (
        <div
          key={place.id}
          className="place-table-row"
          role="row"
          data-marked={place.id === marked}
          onPointerEnter={() => onMark(place.id)}
          onPointerLeave={() => onMark(null)}
          onFocus={() => onMark(place.id)}
          onBlur={() => onMark(null)}
        >
          <span className="place-table-name" role="cell">
            <span className="place-table-mark" aria-hidden="true" />
            <a
              href={routeHash({ page: "places", tab: null, placeId: place.id })}
              onClick={(event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey) return
                event.preventDefault()
                onOpen(place.id)
              }}
            >
              {place.name}
            </a>
          </span>
          <span className="place-table-visits" role="cell">
            {visits === null ? "…" : visits.toLocaleString()}
          </span>
          <span className="place-table-radius" role="cell">
            {place.radius} m
          </span>
          <span className="place-table-added" role="cell">
            {addedText(place, today)}
          </span>
          <span className="place-table-go" aria-hidden="true">
            <ChevronRightIcon />
          </span>
        </div>
      ))}
    </div>
  )
}
