/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ComponentProps, lazy, Suspense } from "react"
import { ErrorBoundary } from "../../ui/ErrorBoundary.tsx"
import { MapUnavailable } from "./MapUnavailable.tsx"
import "./PlaceMapFrame.css"

const PlaceMap = lazy(() => import("./PlaceMap.tsx").then(({ PlaceMap }) => ({ default: PlaceMap })))

/** `PlaceMap`, loaded once a page or a dialog shows it. A browser keeps a failed import, so then only a reload helps. */
export function LazyPlaceMap({ inDialog, ...props }: ComponentProps<typeof PlaceMap> & { inDialog?: boolean }) {
  return (
    <ErrorBoundary
      fallback={
        <div className="place-map-canvas">
          {/* A reload would lose what was typed in the dialog, which works without the map. */}
          <MapUnavailable onRetry={inDialog ? undefined : () => location.reload()} />
        </div>
      }
    >
      <Suspense fallback={<div className="place-map-canvas" />}>
        <PlaceMap {...props} />
      </Suspense>
    </ErrorBoundary>
  )
}
