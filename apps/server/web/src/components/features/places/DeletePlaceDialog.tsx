/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useLayoutEffect, useRef, useState } from "react"
import { SignedOut } from "../../../api.ts"
import { UnreadablePlaces } from "../../../places/changePlaces.ts"
import type { NamedPlace } from "../../../../../../../packages/shared/src/places.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { deleteText } from "./placeText.ts"

type Props = {
  place: NamedPlace
  /** Its visits, null while they are counted. */
  visits: number | null
  /** Deletes the place; throws when that fails. */
  onDelete: () => Promise<void>
  onClose: () => void
  onSignedOut: () => void
}

/** Asks before a place goes. Open while mounted. */
export function DeletePlaceDialog({ place, visits, onDelete, onClose, onSignedOut }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function remove() {
    setDeleting(true)
    setError(null)
    try {
      await onDelete()
    } catch (failure) {
      if (failure instanceof SignedOut) return onSignedOut()
      setError(
        failure instanceof UnreadablePlaces
          ? "Your places couldn't be opened, so nothing was deleted."
          : "Deleting didn't work. Try again."
      )
      setDeleting(false)
    }
  }

  return (
    <Dialog ref={ref} title={`Delete ${place.name}?`} onClose={onClose}>
      <p className="card-text">{deleteText(visits)}</p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="actions">
        <Button variant="plain" onClick={() => ref.current?.close()}>
          Cancel
        </Button>
        <Button variant="danger" disabled={deleting} onClick={remove}>
          {deleting ? "Deleting…" : "Delete"}
        </Button>
      </div>
    </Dialog>
  )
}
