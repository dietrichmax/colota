/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ComponentProps, lazy, Suspense } from "react"
import { ErrorBoundary } from "../../ui/ErrorBoundary.tsx"
import { MapUnavailable } from "./MapUnavailable.tsx"
import "./MapFrame.css"

const DayMap = lazy(() => import("./DayMap.tsx").then(({ DayMap }) => ({ default: DayMap })))

/** `DayMap`, loaded once a page shows it. A browser keeps a failed import, so without its code only a reload helps. */
export function LazyDayMap(props: ComponentProps<typeof DayMap>) {
  const { children, unavailableText } = props
  return (
    <ErrorBoundary
      fallback={
        <div className="day-map">
          <MapUnavailable text={unavailableText} onRetry={() => location.reload()} />
          {children}
        </div>
      }
    >
      <Suspense fallback={<div className="day-map">{children}</div>}>
        <DayMap {...props} />
      </Suspense>
    </ErrorBoundary>
  )
}
