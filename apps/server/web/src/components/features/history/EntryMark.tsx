/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Entry, tripColor } from "../../../history/timeline.ts"
import "./EntryMark.css"

/** A trip's colour bar or a stay's place number, as the map draws them. */
export function EntryMark({ entry }: { entry: Entry }) {
  return (
    <span className="entry-mark" aria-hidden="true">
      {entry.kind === "trip" ? (
        <span className="entry-mark-trip" style={{ background: tripColor(entry.trip) }} />
      ) : (
        <span className="entry-mark-stay">{entry.place}</span>
      )}
    </span>
  )
}
