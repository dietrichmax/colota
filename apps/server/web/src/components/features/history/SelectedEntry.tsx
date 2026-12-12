/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Entry, Stay } from "../../../history/timeline.ts"
import { Button } from "../../ui/Button.tsx"
import { EntryMark } from "./EntryMark.tsx"
import { describe } from "./entryText.ts"
import "../map/MapCard.css"

/** Both are missing while the places load, so a stay can't be named twice. */
type Props = { entry: Entry; onName?: (stay: Stay) => void; onRename?: (stay: Stay) => void }

/** The entry picked in the list or on the map, named over the map so it's clear what the map shows. */
export function SelectedEntry({ entry, onName, onRename }: Props) {
  const { time, title, sub } = describe(entry)
  return (
    <div className="map-card floating" id="selected-entry" tabIndex={-1}>
      <EntryMark entry={entry} />
      <div className="map-card-text">
        <p className="map-card-title">{title}</p>
        <p className="map-card-sub">
          {time} · {sub}
        </p>
      </div>
      {entry.kind === "stay" && (onName || onRename) && (
        <div className="map-card-actions">
          {onRename && (
            <Button variant="plain" aria-haspopup="dialog" onClick={() => onRename(entry)}>
              Rename
            </Button>
          )}
          {onName && (
            <Button variant="plain" aria-haspopup="dialog" onClick={() => onName(entry)}>
              {entry.name ? "New place here" : "Name this place"}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
