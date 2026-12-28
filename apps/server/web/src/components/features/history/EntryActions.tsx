/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Entry, Stay } from "../../../history/timeline.ts"
import { opensElsewhere } from "../../../utils/route.ts"
import { Button } from "../../ui/Button.tsx"

/** What can be done with a picked entry; one that doesn't apply is left out. */
export type EntryActionProps = {
  entry: Entry
  /** A link, so Ctrl, Cmd or Shift open it as the browser does. */
  details?: { href: string; onOpen: () => void }
  onName?: (stay: Stay) => void
  onMerge?: () => void
  /** Opens the time span of a stay to move to the trash. A trip goes there from its own page. */
  onTrash?: () => void
}

function DetailsLink({ entry, details }: Pick<EntryActionProps, "entry" | "details">) {
  if (!details) return null
  return (
    <a
      className="button plain"
      href={details.href}
      onClick={(event) => {
        if (opensElsewhere(event)) return
        event.preventDefault()
        details.onOpen()
      }}
    >
      {entry.kind === "stay" ? "Place details" : "Trip details"}
    </a>
  )
}

function NameButton({ entry, onName }: Pick<EntryActionProps, "entry" | "onName">) {
  if (entry.kind === "trip" || !onName) return null
  return (
    <Button variant="plain" aria-haspopup="dialog" onClick={() => onName(entry)}>
      {entry.name ? <span>This wasn't {entry.name}</span> : "Name this place"}
    </Button>
  )
}

/** Every action, for the entry's row. */
export function EntryActions({ entry, details, onName, onMerge, onTrash }: EntryActionProps) {
  return (
    <>
      <DetailsLink entry={entry} details={details} />
      <NameButton entry={entry} onName={onName} />
      {onMerge && (
        <Button variant="plain" onClick={onMerge}>
          Merge trips
        </Button>
      )}
      {onTrash && (
        <Button variant="plain" aria-haspopup="dialog" onClick={onTrash}>
          Move visit to trash…
        </Button>
      )}
    </>
  )
}

/** The one action the label on the map has room for: the entry's page, or a name for a stay without one. */
export function MainAction({ entry, details, onName }: EntryActionProps) {
  return details ? <DetailsLink entry={entry} details={details} /> : <NameButton entry={entry} onName={onName} />
}
