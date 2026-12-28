/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { PlaceRow } from "../../../places/placeRows.ts"
import { opensElsewhere, routeHash } from "../../../utils/route.ts"
import { lastVisitText } from "./placeText.ts"
import "../history/EntryMark.css"
import "../history/HistoryRow.css"
import "./PlaceList.css"

type Props = {
  rows: PlaceRow[]
  today: string
  onOpen: (placeId: string) => void
  /** The place whose pin the pointer is on; a row under the pointer or with the focus marks its own. */
  marked: string | null
  onMark: (placeId: string | null) => void
}

/** The places with their visits; a row opens its place. */
export function PlaceList({ rows, today, onOpen, marked, onMark }: Props) {
  return (
    <ol className="history-rows place-rows" aria-label="Your places">
      {rows.map(({ place, visits }) => (
        <li
          key={place.id}
          className="history-row"
          data-marked={place.id === marked}
          onPointerEnter={() => onMark(place.id)}
          onPointerLeave={() => onMark(null)}
          onFocus={() => onMark(place.id)}
          onBlur={() => onMark(null)}
        >
          <a
            className="pressable"
            href={routeHash({ page: "places", tab: null, placeId: place.id })}
            onClick={(event) => {
              if (opensElsewhere(event)) return
              event.preventDefault()
              onOpen(place.id)
            }}
          >
            <span className="entry-mark-stay" data-picked={place.id === marked} aria-hidden="true" />
            <span className="history-row-text">
              <span>{place.name}</span>
              <span>{lastVisitText(visits, today)}</span>
            </span>
            <span className="history-row-end">
              {visits ? visits.length.toLocaleString() : "…"}
              {visits && <span className="visually-hidden">{visits.length === 1 ? " visit" : " visits"}</span>}
            </span>
          </a>
        </li>
      ))}
    </ol>
  )
}
