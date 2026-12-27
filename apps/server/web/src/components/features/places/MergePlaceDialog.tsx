/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, Suspense } from "react"
import type { NamedPlace } from "../../../../../../../packages/shared/src/places.ts"
import { ConfirmDialog } from "../../ui/ConfirmDialog.tsx"
import { ErrorBoundary } from "../../ui/ErrorBoundary.tsx"
import { type MergeCounts, mergeText, saveProblem } from "./placeText.ts"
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
}

/** Shows what merging `other` into `keep` does, with the grown circle beside the circles it touches, and asks. Open while mounted. */
export function MergePlaceDialog({ keep, other, radius, counts, onMerge, onClose }: Props) {
  return (
    <ConfirmDialog
      title={`Merge ${other.name} into ${keep.name}?`}
      confirm="Merge"
      busy="Merging…"
      onConfirm={onMerge}
      problem={(failure) => saveProblem(failure, "Merging", "merged")}
      onClose={onClose}
    >
      <p className="card-text">{mergeText(keep, other, radius, counts)}</p>
      <ErrorBoundary fallback={null}>
        <Suspense fallback={<div className="place-map-canvas" />}>
          <PlaceMap
            places={[{ ...keep, radius }, other, ...(counts?.losing.map(({ place }) => place) ?? [])]}
            label={`Map of ${keep.name} with a circle of ${radius} m and ${other.name} with ${other.radius} m`}
          />
        </Suspense>
      </ErrorBoundary>
    </ConfirmDialog>
  )
}
