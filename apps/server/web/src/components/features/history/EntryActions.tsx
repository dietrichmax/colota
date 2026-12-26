/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Entry, Stay } from "../../../history/timeline.ts"
import { Button } from "../../ui/Button.tsx"

/** What can be done with a picked entry; one that doesn't apply is left out. */
export type EntryActionProps = {
  entry: Entry
  /** A link, so Ctrl, Cmd or Shift open it as the browser does. */
  details?: { href: string; onOpen: () => void }
  onName?: (stay: Stay) => void
  onMerge?: () => void
  /** Moves a trip to the trash at once, for a stay opens the time span to move. */
  onTrash: () => void
}

type Variant = "plain" | "secondary"

function DetailsLink({ entry, details, variant }: Pick<EntryActionProps, "entry" | "details"> & { variant: Variant }) {
  if (!details) return null
  return (
    <a
      className={`button ${variant}`}
      href={details.href}
      onClick={(event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return
        event.preventDefault()
        details.onOpen()
      }}
    >
      {entry.kind === "stay" ? "Place details" : "Trip details"}
    </a>
  )
}

function NameButton({ entry, onName, variant }: Pick<EntryActionProps, "entry" | "onName"> & { variant: Variant }) {
  if (entry.kind === "trip" || !onName) return null
  return (
    <Button variant={variant} aria-haspopup="dialog" onClick={() => onName(entry)}>
      {entry.name ? <span>This wasn't {entry.name}</span> : "Name this place"}
    </Button>
  )
}

/** Every action, for the entry's row and a phone's card. */
export function EntryActions({ entry, details, onName, onMerge, onTrash }: EntryActionProps) {
  const stay = entry.kind === "stay"
  return (
    <>
      <DetailsLink entry={entry} details={details} variant="plain" />
      <NameButton entry={entry} onName={onName} variant="plain" />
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
}

/** The one action the label on the map has room for: the entry's page, or a name for a stay without one. */
export function MainAction({ entry, details, onName }: EntryActionProps) {
  return details ? (
    <DetailsLink entry={entry} details={details} variant="secondary" />
  ) : (
    <NameButton entry={entry} onName={onName} variant="secondary" />
  )
}
