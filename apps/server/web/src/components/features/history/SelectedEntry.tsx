/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Entry, Stay } from "../../../history/timeline.ts"
import { Button } from "../../ui/Button.tsx"
import { MapCard } from "../map/MapCard.tsx"
import { EntryMark } from "./EntryMark.tsx"
import { describe } from "./entryText.ts"

/**
 * `onName` and `onRename` are missing while the places load, so a stay can't be named twice, and `onMerge` while the
 * trip edits load or on a stay without a trip on both sides. `details` opens a trip's own page, as a link that Ctrl, Cmd
 * or Shift open as the browser does.
 */
type Props = {
  entry: Entry
  onName?: (stay: Stay) => void
  onRename?: (stay: Stay) => void
  onMerge?: () => void
  details?: { href: string; onOpen: () => void }
  onClose: () => void
}

/** The entry picked in the list or on the map, named over the map so it's clear what the map shows. */
export function SelectedEntry({ entry, onName, onRename, onMerge, details, onClose }: Props) {
  const { time, title, sub } = describe(entry)
  const actions =
    entry.kind === "stay"
      ? (onName || onRename || onMerge) && (
          <>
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
            {onMerge && (
              <Button variant="plain" onClick={onMerge}>
                Merge trips
              </Button>
            )}
          </>
        )
      : details && (
          <a
            className="button plain"
            href={details.href}
            onClick={(event) => {
              if (event.ctrlKey || event.metaKey || event.shiftKey) return
              event.preventDefault()
              details.onOpen()
            }}
          >
            Trip details
          </a>
        )
  return (
    <MapCard id="selected-entry" tabIndex={-1} onClose={onClose} actions={actions}>
      <EntryMark entry={entry} />
      <div className="map-card-text">
        <p className="map-card-title">{title}</p>
        <p className="map-card-sub">
          {time} · {sub}
        </p>
      </div>
    </MapCard>
  )
}
