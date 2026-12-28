/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { Button } from "../../ui/Button.tsx"
import "./MapUnavailable.css"

type Props = {
  /** What still works without the map. */
  text?: string
  /** While it loads again. The button stays pressable, so it keeps the focus. */
  busy?: boolean
  /** Left out where trying again would cost more than the map is worth. */
  onRetry?: () => void
}

/** Covers the box of a map that couldn't load. */
export function MapUnavailable({ text, busy = false, onRetry }: Props) {
  return (
    <div className="map-unavailable" role="alert">
      <p className="map-unavailable-title">Map unavailable</p>
      {text && <p>{text}</p>}
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          {busy ? "Trying…" : "Try again"}
        </Button>
      )}
    </div>
  )
}
