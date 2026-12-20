/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useLayoutEffect, useRef, useState } from "react"
import { deleteMapLayer, type MapLayer, SignedOut } from "../../../api.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"

type Props = { layer: MapLayer; onDeleted: () => void; onClose: () => void; onSignedOut: () => void }

/** Asks before a layer goes. Open while mounted. */
export function DeleteLayerDialog({ layer, onDeleted, onClose, onSignedOut }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [deleting, setDeleting] = useState(false)
  const [failed, setFailed] = useState(false)

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function remove() {
    setDeleting(true)
    setFailed(false)
    try {
      await deleteMapLayer(layer.id)
      onDeleted()
    } catch (failure) {
      if (failure instanceof SignedOut) return onSignedOut()
      setFailed(true)
      setDeleting(false)
    }
  }

  return (
    <Dialog ref={ref} title={`Delete ${layer.name}?`} onClose={onClose}>
      <p className="card-text">Nobody on this server can pick it any more once their page loads again.</p>
      {failed && <ErrorMessage>Deleting didn't work. Try again.</ErrorMessage>}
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
