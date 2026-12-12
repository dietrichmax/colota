/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Entry } from "../../../history/timeline.ts"
import { EntryMark } from "./EntryMark.tsx"
import { describe } from "./entryText.ts"
import "./SelectedEntry.css"

/** The entry picked in the list or on the map, named over the map so it's clear what the map shows. */
export function SelectedEntry({ entry }: { entry: Entry }) {
  const { time, title, sub } = describe(entry)
  return (
    <div className="selected-entry floating" id="selected-entry" tabIndex={-1}>
      <EntryMark entry={entry} />
      <div>
        <p className="selected-entry-title">{title}</p>
        <p className="selected-entry-sub">
          {time} · {sub}
        </p>
      </div>
    </div>
  )
}
