/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { MapCard } from "../map/MapCard.tsx"
import { EntryActions, type EntryActionProps } from "./EntryActions.tsx"
import { EntryMark } from "./EntryMark.tsx"
import { describe, line } from "./entryText.ts"

/** The picked entry on a phone, where the map hides the list with its row. */
export function SelectedEntry({ onClose, ...actions }: EntryActionProps & { onClose: () => void }) {
  const { time, title, sub } = describe(actions.entry)
  return (
    <MapCard id="selected-entry" tabIndex={-1} onClose={onClose} actions={<EntryActions {...actions} />}>
      <EntryMark entry={actions.entry} picked />
      <div className="map-card-text">
        <p className="map-card-title">{title}</p>
        <p className="map-card-sub">{line(time, ...sub)}</p>
      </div>
    </MapCard>
  )
}
