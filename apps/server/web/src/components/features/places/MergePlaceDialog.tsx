/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react"
import { SignedOut } from "../../../api.ts"
import { UnreadablePlaces } from "../../../places/changePlaces.ts"
import type { NamedPlace } from "../../../../../../../packages/shared/src/places.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorBoundary } from "../../ui/ErrorBoundary.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { type MergeCounts, mergeText } from "./placeText.ts"
import "../map/PlaceMapFrame.css"

const PlaceMap = lazy(() => import("../map/PlaceMap.tsx").then(({ PlaceMap }) => ({ default: PlaceMap })))

type Props = {
  keep: NamedPlace
  other: NamedPlace
  /** The radius `keep` gets. */
  radius: number
  /** What the merge does to the visits, null while they are counted. */
  counts: MergeCounts | null
  /** Merges the two; throws when that fails. */
  onMerge: () => Promise<void>
  onClose: () => void
  onSignedOut: () => void
}

/** Shows what merging `other` into `keep` does, with the grown circle beside the circles it touches, and asks. Open while mounted. */
export function MergePlaceDialog({ keep, other, radius, counts, onMerge, onClose, onSignedOut }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [merging, setMerging] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function merge() {
    setMerging(true)
    setError(null)
    try {
      await onMerge()
      ref.current?.close()
    } catch (failure) {
      if (failure instanceof SignedOut) return onSignedOut()
      setError(
        failure instanceof UnreadablePlaces
          ? "Your places couldn't be opened, so nothing was merged."
          : "Merging didn't work. Try again."
      )
      setMerging(false)
    }
  }

  return (
    <Dialog ref={ref} title={`Merge ${other.name} into ${keep.name}?`} onClose={onClose}>
      <p className="card-text">{mergeText(keep, other, radius, counts)}</p>
      <ErrorBoundary fallback={null}>
        <Suspense fallback={<div className="place-map-canvas" />}>
          <PlaceMap
            places={[{ ...keep, radius }, other, ...(counts?.losing.map(({ place }) => place) ?? [])]}
            label={`Map of ${keep.name} with a circle of ${radius} m and ${other.name} with ${other.radius} m`}
          />
        </Suspense>
      </ErrorBoundary>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="actions">
        <Button variant="plain" onClick={() => ref.current?.close()}>
          Cancel
        </Button>
        <Button disabled={merging} onClick={merge}>
          {merging ? "Merging…" : "Merge"}
        </Button>
      </div>
    </Dialog>
  )
}
