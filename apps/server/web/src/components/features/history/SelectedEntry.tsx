/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Entry, Stay } from "../../../history/timeline.ts"
import { Button } from "../../ui/Button.tsx"
import { MapCard } from "../map/MapCard.tsx"
import { EntryMark } from "./EntryMark.tsx"
import { describe, line } from "./entryText.ts"

/** An action is left out where it doesn't apply; `details` is a link, so Ctrl, Cmd or Shift open it as the browser does. */
type Props = {
  entry: Entry
  onName?: (stay: Stay) => void
  onMerge?: () => void
  details?: { href: string; onOpen: () => void }
  /** Moves a trip to the trash at once, for a stay opens the time span to move. */
  onTrash: () => void
  onClose: () => void
}

/** The entry picked in the list or on the map, named over the map so it's clear what the map shows. */
export function SelectedEntry({ entry, onName, onMerge, details, onTrash, onClose }: Props) {
  const { time, title, sub } = describe(entry)
  const stay = entry.kind === "stay" ? entry : null
  const actions = (
    <>
      {details && (
        <a
          className="button plain"
          href={details.href}
          onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) return
            event.preventDefault()
            details.onOpen()
          }}
        >
          {stay ? "Place details" : "Trip details"}
        </a>
      )}
      {stay && onName && (
        <Button variant="plain" aria-haspopup="dialog" onClick={() => onName(stay)}>
          {stay.name ? <span>This wasn't {stay.name}</span> : "Name this place"}
        </Button>
      )}
      {onMerge && (
        <Button variant="plain" onClick={onMerge}>
          Merge trips
        </Button>
      )}
      <Button variant="plain" aria-haspopup={stay ? "dialog" : undefined} onClick={onTrash}>
        {stay ? "Move visit to trash…" : "Move trip to trash"}
      </Button>
    </>
  )
  return (
    <MapCard id="selected-entry" tabIndex={-1} onClose={onClose} actions={actions}>
      <EntryMark entry={entry} />
      <div className="map-card-text">
        <p className="map-card-title">{title}</p>
        <p className="map-card-sub">{line(time, ...sub)}</p>
      </div>
    </MapCard>
  )
}
